-- 仅在隔离的测试库中创建。旧流水被意外重写，或指定预算写到最后一步时，模拟数据库拒绝操作。
DELIMITER //
CREATE TRIGGER guard_unchanged_record BEFORE UPDATE ON xj_record FOR EACH ROW
BEGIN
    IF OLD.record_id = 'test_unchanged' AND NEW.note = OLD.note THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unexpected rewrite of unchanged record';
    END IF;
END//
CREATE TRIGGER guard_unchanged_delete BEFORE DELETE ON xj_record FOR EACH ROW
BEGIN
    IF OLD.record_id = 'test_unchanged' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unexpected delete of unchanged record';
    END IF;
END//
CREATE TRIGGER reject_test_budget BEFORE INSERT ON xj_budget_part FOR EACH ROW
BEGIN
    IF NEW.category_id = 'test_rollback' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Simulated failure after record writes';
    END IF;
END//
DELIMITER ;
