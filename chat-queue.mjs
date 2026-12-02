import { createHash } from 'node:crypto';

// Keep admission shared across website instances. The database stores only leases and ownership.
const activeLimit = 2;
const waitingLimit = 8;
const schema = `
DO $queue$
BEGIN
  PERFORM pg_advisory_xact_lock(920251131);
  CREATE TABLE IF NOT EXISTS shulianke_bi.chat_admission (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id uuid NOT NULL,
    revision integer NOT NULL,
    session_id uuid NOT NULL,
    ticket uuid NOT NULL UNIQUE,
    login_hash text NOT NULL,
    running boolean NOT NULL DEFAULT false,
    expires_at timestamptz NOT NULL,
    UNIQUE (account_id, revision, session_id)
  );

  CREATE OR REPLACE FUNCTION shulianke_bi.chat_queue(
    operation text, owner_id uuid, owner_revision integer, conversation_id uuid,
    pass uuid, owner_login text, active_limit integer, waiting_limit integer
  ) RETURNS TABLE (state text, ahead integer) LANGUAGE plpgsql AS $function$
  DECLARE
    entry shulianke_bi.chat_admission%ROWTYPE;
    lease_now timestamptz;
    occupied integer;
    waiting_before integer;
  BEGIN
    PERFORM pg_advisory_xact_lock(920251131);
    lease_now := clock_timestamp();
    DELETE FROM shulianke_bi.chat_admission q WHERE q.expires_at <= lease_now;
    SELECT q.* INTO entry FROM shulianke_bi.chat_admission q
      WHERE q.account_id = owner_id AND q.revision = owner_revision AND q.session_id = conversation_id;
    IF FOUND AND (entry.ticket <> pass OR entry.login_hash <> owner_login) THEN
      RETURN QUERY SELECT 'conflict'::text, 0;
      RETURN;
    END IF;

    IF operation IN ('cancel', 'release', 'renew') THEN
      IF operation = 'renew' THEN
        UPDATE shulianke_bi.chat_admission q SET expires_at = lease_now + interval '75 seconds'
          WHERE q.sequence = entry.sequence AND q.running;
      ELSE
        DELETE FROM shulianke_bi.chat_admission q
          WHERE q.sequence = entry.sequence AND q.running = (operation = 'release');
      END IF;
      IF FOUND THEN RETURN QUERY SELECT 'ok'::text, 0;
      ELSE RETURN QUERY SELECT 'expired'::text, 0;
      END IF;
      RETURN;
    END IF;

    IF entry.sequence IS NULL AND operation = 'join' THEN
      IF (SELECT count(*) FROM shulianke_bi.chat_admission WHERE NOT running) >= waiting_limit THEN
        RETURN QUERY SELECT 'full'::text, 0;
        RETURN;
      END IF;
      INSERT INTO shulianke_bi.chat_admission (account_id, revision, session_id, ticket, login_hash, expires_at)
        VALUES (owner_id, owner_revision, conversation_id, pass, owner_login, lease_now + interval '30 seconds')
        ON CONFLICT (ticket) DO NOTHING RETURNING * INTO entry;
    END IF;
    IF entry.sequence IS NULL THEN
      RETURN QUERY SELECT 'expired'::text, 0;
      RETURN;
    END IF;
    IF entry.running THEN
      RETURN QUERY SELECT 'conflict'::text, 0;
      RETURN;
    END IF;

    SELECT count(*) FILTER (WHERE q.running),
           count(*) FILTER (WHERE NOT q.running AND q.sequence < entry.sequence)
      INTO occupied, waiting_before FROM shulianke_bi.chat_admission q;
    IF occupied + waiting_before < active_limit THEN
      IF operation = 'claim' THEN
        UPDATE shulianke_bi.chat_admission q
          SET running = true, expires_at = lease_now + interval '75 seconds' WHERE q.sequence = entry.sequence;
        RETURN QUERY SELECT 'running'::text, 0;
        RETURN;
      END IF;
      UPDATE shulianke_bi.chat_admission q
        SET expires_at = lease_now + interval '30 seconds' WHERE q.sequence = entry.sequence;
      RETURN QUERY SELECT 'ready'::text, 0;
    ELSE
      UPDATE shulianke_bi.chat_admission q
        SET expires_at = lease_now + interval '30 seconds' WHERE q.sequence = entry.sequence;
      RETURN QUERY SELECT 'queued'::text, greatest(0, waiting_before - greatest(0, active_limit - occupied));
    END IF;
  END
  $function$;
  REVOKE ALL ON FUNCTION shulianke_bi.chat_queue(text, uuid, integer, uuid, uuid, text, integer, integer) FROM PUBLIC;
END
$queue$`;

export function createChatQueue(query) {
  let initializing;
  return async function admission(operation, identity, session, ticket, token) {
    if (!initializing) {
      initializing = query(schema).catch(error => {
        initializing = undefined;
        throw error;
      });
    }
    await initializing;
    const ownerLogin = createHash('sha256').update(token).digest('hex');
    const { rows: [result] } = await query(
      'SELECT * FROM shulianke_bi.chat_queue($1, $2, $3, $4, $5, $6, $7, $8)',
      [operation, identity.id, identity.revision, session, ticket, ownerLogin, activeLimit, waitingLimit],
    );
    return result;
  };
}
