-- 在部署包目录中用 mysql 客户端执行一次，确保能读取同目录的 schema.sql。
-- 遇到同名库或用户停止，请先核实原数据。已有库升级时不要运行此文件。
-- 保存 CREATE USER 随机生成的密码，仅在本机配置文件或部署环境中填写。
CREATE DATABASE ledger_demo CHARACTER SET utf8mb4;
USE ledger_demo;
SOURCE schema.sql
CREATE USER 'ledger_app'@'127.0.0.1' IDENTIFIED BY RANDOM PASSWORD;
GRANT SELECT, INSERT, UPDATE, DELETE
    ON ledger_demo.* TO 'ledger_app'@'127.0.0.1';
