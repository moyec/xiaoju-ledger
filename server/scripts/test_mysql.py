#!/usr/bin/env python3
"""在独立目录和随机回环端口运行一次联调，不读取或修改系统 MySQL 配置。"""
import datetime
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

SERVER = Path(__file__).resolve().parents[1]
MYSQL = Path(os.environ.get("MYSQL_HOME", "/usr/local/mysql"))
SIGNALS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
TAIL_BYTES = 1_048_576
interrupted = False


def cancel(_signum, _frame):
    # 让主循环在保存 Popen 句柄以后退出，避免中断发生在创建进程和登记 PID 之间。
    global interrupted
    interrupted = True


def check_cancel():
    if interrupted:
        raise KeyboardInterrupt


def save_tail(log, pid):
    directory = Path("/private/tmp/mysql-log")
    directory.mkdir(parents=True, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    with log.open("rb") as source:
        size = os.fstat(source.fileno()).st_size
        count = min(size, TAIL_BYTES)
        source.seek(size - count)
        data = source.read(count)
        if len(data) != count:
            raise OSError("采样期间原日志长度发生变化")
    with tempfile.NamedTemporaryFile(dir=directory, prefix=f"{stamp}-mysqld-{pid}-",
                                     suffix=".log", delete=False) as excerpt:
        excerpt.write(data)
        path = excerpt.name
    print(f"MySQL 错误日志摘录 {path}", file=sys.stderr, flush=True)


def stop_mysql(process, admin, root, log):
    """mysqladmin 只负责请求关机。删除前必须 wait 确认最初启动的子进程已退出。"""
    try:
        if process.poll() is None:
            try:
                subprocess.run([*admin, "shutdown"], check=True, timeout=8,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except (OSError, subprocess.SubprocessError):
                # 初始化未完成或 socket 不可用时，用 MySQL 的正常关机信号。
                if process.poll() is None:
                    process.send_signal(signal.SIGTERM)
        result = process.wait(timeout=25)
        if result is None:
            raise RuntimeError("无法确认 mysqld 的退出状态")
    except BaseException as error:
        print(f"清理已停止，保留 PID={process.pid} 目录={root} 原始日志={log} 原因={error}",
              file=sys.stderr, flush=True)
        if isinstance(error, subprocess.TimeoutExpired):
            try:
                save_tail(log, process.pid)
            except Exception as failure:
                print(f"错误日志摘录失败，原始日志保留在 {log}，原因={failure}", file=sys.stderr)
        raise
    print(f"已确认 mysqld PID={process.pid} 退出，退出码={result}", flush=True)


def wait_command(process, timeout):
    deadline = time.monotonic() + timeout
    while process.poll() is None:
        check_cancel()
        if time.monotonic() >= deadline:
            raise subprocess.TimeoutExpired(process.args, timeout)
        time.sleep(0.15)
    if process.returncode:
        raise subprocess.CalledProcessError(process.returncode, process.args)


def run_test():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    root = Path(tempfile.mkdtemp(prefix="xj-db-", dir="/private/tmp"))
    log = root / "mysql.err"
    client = root / "client.cnf"
    init = root / "init.sql"
    password = secrets.token_hex(24)
    admin = [str(MYSQL / "bin/mysqladmin"), f"--defaults-file={client}"]
    common = [str(MYSQL / "bin/mysqld"), "--no-defaults", f"--basedir={MYSQL}",
              f"--datadir={root}/data", f"--log-error={log}", f"--tmpdir={root}",
              f"--pid-file={root}/mysqld.pid", f"--socket={root}/mysql.sock",
              "--secure-file-priv=NULL", "--skip-log-bin", "--mysqlx=0"]
    mysqld = None
    try:
        client.write_text(f"[client]\nprotocol=SOCKET\nsocket={root}/mysql.sock\nuser=root\npassword={password}\n")
        init.write_text(f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{password}';\n"
                        "CREATE DATABASE ledger_target_demo CHARACTER SET utf8mb4;\n"
                        f"CREATE USER 'xj_test'@'127.0.0.1' IDENTIFIED BY '{password}';\n"
                        "GRANT SELECT, INSERT, UPDATE, DELETE ON ledger_target_demo.* TO 'xj_test'@'127.0.0.1';\n")
        check_cancel()
        mysqld = subprocess.Popen([*common, "--initialize-insecure"], start_new_session=True)
        print(f"初始化 PID={mysqld.pid} 目录={root} 日志={log}", flush=True)
        wait_command(mysqld, 90)
        check_cancel()
        mysqld = subprocess.Popen([*common, f"--port={port}", "--bind-address=127.0.0.1",
                                  "--skip-name-resolve", f"--init-file={init}"], start_new_session=True)
        print(f"测试 mysqld PID={mysqld.pid} 目录={root} 日志={log}", flush=True)
        for _ in range(150):
            check_cancel()
            if mysqld.poll() is not None:
                raise RuntimeError("测试 MySQL 启动失败")
            if subprocess.run([*admin, "status"], capture_output=True, timeout=3).returncode == 0:
                break
            time.sleep(0.2)
        else:
            raise RuntimeError("测试 MySQL 启动超时")

        # 使用与部署包相同的建表脚本。业务账号只有读写数据的权限。
        mysql = [str(MYSQL / "bin/mysql"), f"--defaults-file={client}", "--default-character-set=utf8mb4"]
        # 只在刚启动的实例中创建模拟源库。执行原样交付的离线导入，随后通过真实 HTTP 验证内容。
        current = subprocess.check_output([*mysql, "-NBe", "SELECT @@datadir"], text=True, timeout=5)
        if Path(current.strip()).resolve() != (root / "data").resolve():
            raise RuntimeError("测试数据库目录不匹配")
        target = "ledger_target_demo"
        for sql in ("deploy/el/schema.sql", "src/test/sql/import-fixture.sql",
                    "deploy/el/import-once.sql", "src/test/sql/record-guard.sql"):
            check_cancel()
            with (SERVER / sql).open("rb") as source:
                subprocess.run([*mysql, target], stdin=source, check=True, timeout=30)
        check = (SERVER / "deploy/el/check-comments.sql").read_text()
        comments = subprocess.check_output([*mysql, "-NB", target], input=check, text=True, timeout=10)
        if len(comments.splitlines()) != 189:
            raise RuntimeError("检查脚本未返回 189 个字段")
        # 同一个隔离实例另建十表库，放入已有流水后走正式升级脚本，核对两条安装路径的结果。
        upgrade = "xj_upgrade_test"
        subprocess.run([*mysql, "-e", f"CREATE DATABASE {upgrade} CHARACTER SET utf8mb4"], check=True, timeout=5)
        with (SERVER / "src/test/sql/schema-r3.sql").open("rb") as source:
            subprocess.run([*mysql, upgrade], stdin=source, check=True, timeout=30)
        for table in ("account", "session", "ledger", "category", "wallet", "record", "budget", "budget_part"):
            # 老版本的支付方式还没有 icon 列。
            fields = {"wallet": "account_id, wallet_id, name, enabled, sort_order",
                      "account": "id, identity_hash, created_at"}.get(table, "*")
            subprocess.run([*mysql, upgrade, "-e", f"INSERT INTO xj_{table} SELECT {fields} FROM {target}.xj_{table}"],
                           check=True, timeout=10)
        with (SERVER / "deploy/el/upgrade-v14.sql").open("rb") as source:
            subprocess.run([*mysql, upgrade], stdin=source, check=True, timeout=60)
        for patch in ("upgrade-v150.sql", "upgrade-v151.sql"):
            with (SERVER / "deploy/el" / patch).open("rb") as source:
                subprocess.run([*mysql, upgrade], stdin=source, check=True, timeout=60)
        upgraded = subprocess.check_output([*mysql, "-NB", upgrade], input=check, text=True, timeout=10)
        if upgraded != comments:
            raise RuntimeError("旧库升级和新库列定义或中文注释不一致")
        matches = subprocess.check_output([*mysql, "-NBe",
            "SELECT COUNT(*) = (SELECT COUNT(*) FROM ledger_target_demo.xj_record) AND COUNT(*) > 0 "
            "FROM xj_record r JOIN xj_book_space s ON s.id = r.account_id AND s.owner_id = r.account_id "
            "JOIN ledger_target_demo.xj_record o ON r.account_id=o.account_id "
            "AND r.record_id=o.record_id AND r.amount_fen=o.amount_fen", upgrade], text=True, timeout=10)
        if matches.strip() != "1":
            raise RuntimeError("升级后原有流水或所属账本不一致")
        print("十表库原地升级、流水核对及新旧库元数据对照通过", flush=True)
        # 第二次导入必须拒绝非空库，不可合并或覆盖。核对原来的版本和毫秒时间仍在。
        duplicate = subprocess.run([*mysql, target], input=(SERVER / "deploy/el/import-once.sql").read_bytes(),
                                   capture_output=True, timeout=30)
        if duplicate.returncode == 0 or b"import_check" not in duplicate.stderr:
            raise RuntimeError("重复导入未按预期被拒绝")
        matched = subprocess.check_output([*mysql, "-NBe",
            "SELECT COUNT(*) FROM xj_ledger n JOIN ledger_source_demo.xj_ledger o USING(account_id) "
            "WHERE n.updated_at=o.updated_at AND n.revision=o.revision AND n.mutation_id=o.mutation_id",
            target], text=True, timeout=10)
        if matched.strip() != "2":
            raise RuntimeError("导入后的版本或时间不一致")
        print("一次性导入、重复导入保护、原始版本与毫秒时间、189 个字段元数据检查通过", flush=True)
        check_cancel()
        env = dict(os.environ, XJ_INTEGRATION="true", DB_USERNAME="xj_test", DB_PASSWORD=password,
                   DB_URL=f"jdbc:mysql://127.0.0.1:{port}/{target}?connectionTimeZone=UTC&characterEncoding=UTF-8")
        # 明确覆盖开发机上已有的 Spring 数据源配置。
        for name in list(env):
            if name.startswith(("SPRING_", "WX_", "WECHAT_", "XJ_PAY_", "XJ_REMINDER_", "XJ_FEEDBACK_", "FEEDBACK_")):
                del env[name]
        # 外置 config/application.yml 可能直接声明业务库地址。测试只加载包内配置。
        env["SPRING_CONFIG_LOCATION"] = "classpath:/application.yml"
        env["WX_APP_ID"] = "integration-client"
        maven = os.environ.get("MVN", str(SERVER / "mvnw"))
        test = subprocess.Popen([maven, "-B", "-ntp", *sys.argv[1:], "verify"], cwd=SERVER, env=env)
        try:
            wait_command(test, 600)
        finally:
            if test.poll() is None:
                test.terminate()
                test.wait(timeout=10)
    except BaseException:
        if log.exists():
            with log.open("rb") as source:
                source.seek(max(0, os.fstat(source.fileno()).st_size - 2048))
                print(source.read(2048).decode(errors="replace"), file=sys.stderr)
        raise
    finally:
        for sig in SIGNALS:
            signal.signal(sig, signal.SIG_IGN)
        if mysqld is not None:
            stop_mysql(mysqld, admin, root, log)
        # stop_mysql 失败会抛出异常，保留整个目录和原始日志。
        shutil.rmtree(root)
        print(f"已清理测试目录 {root}", flush=True)


if __name__ == "__main__":
    for sig in SIGNALS:
        signal.signal(sig, cancel)
    run_test()
