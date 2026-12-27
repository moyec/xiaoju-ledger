-- 只读。先选择新业务库，预期返回 29 张表的 189 个字段，每行同时显示表和列的说明。
SET NAMES utf8mb4;
SELECT t.TABLE_NAME AS `表名`, t.TABLE_COMMENT AS `表注释`,
       c.COLUMN_NAME AS `字段名`, c.COLUMN_TYPE AS `类型`, c.COLUMN_COMMENT AS `字段注释`
FROM information_schema.TABLES t
JOIN information_schema.COLUMNS c
  ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
WHERE t.TABLE_SCHEMA = DATABASE()
  AND LEFT(t.TABLE_NAME, 3) = 'xj_'
ORDER BY t.TABLE_NAME, c.ORDINAL_POSITION;
