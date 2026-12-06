"""The database itself refuses to rewrite history or to accept an unbalanced transaction."""
from django.db import migrations

FORWARD = """
CREATE FUNCTION credo_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append only', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END $$;

CREATE TRIGGER journal_append_only BEFORE UPDATE OR DELETE ON ledger_journaltransaction
  FOR EACH ROW EXECUTE FUNCTION credo_append_only();
CREATE TRIGGER posting_append_only BEFORE UPDATE OR DELETE ON ledger_posting
  FOR EACH ROW EXECUTE FUNCTION credo_append_only();

CREATE FUNCTION credo_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT COALESCE(SUM(amount_millimes), 0) FROM ledger_posting WHERE transaction_id = NEW.transaction_id) <> 0 THEN
    RAISE EXCEPTION 'transaction % is not balanced', NEW.transaction_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER posting_balanced AFTER INSERT ON ledger_posting
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION credo_balanced();
"""

BACKWARD = """
DROP TRIGGER posting_balanced ON ledger_posting;
DROP TRIGGER posting_append_only ON ledger_posting;
DROP TRIGGER journal_append_only ON ledger_journaltransaction;
DROP FUNCTION credo_balanced();
DROP FUNCTION credo_append_only();
"""


class Migration(migrations.Migration):
    dependencies = [("ledger", "0001_initial")]
    operations = [migrations.RunSQL(FORWARD, BACKWARD)]
