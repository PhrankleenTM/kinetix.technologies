const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

(function loadLocalEnv() {
  const file = path.join(__dirname, "..", "..", ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    if (match[1].startsWith("VERCEL")) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!value || value === "[SENSITIVE]") continue;
    process.env[match[1]] = value;
  }
})();

let pool = null;
let schemaPromise = null;

function configured() {
  return Boolean(process.env.DATABASE_URL);
}

function missing() {
  return Object.assign(new Error("DATABASE_URL is not configured."), {
    code: "DB_NOT_CONFIGURED",
  });
}

function getPool() {
  if (!configured()) throw missing();
  if (!pool) {
    const ssl = /sslmode=disable/i.test(process.env.DATABASE_URL)
      ? false
      : { rejectUnauthorized: false };
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl,
      max: Number(process.env.DB_POOL_MAX || 1),
      idleTimeoutMillis: 1000,
      connectionTimeoutMillis: 10000,
    });
  }
  return pool;
}

async function ensureSchema() {
  if (!configured()) throw missing();
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const client = await getPool().connect();
      try {
        await client.query("BEGIN");
        await client.query(`
          CREATE TABLE IF NOT EXISTS cms_kv (
            key text PRIMARY KEY,
            value jsonb NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS cms_admin (
            id boolean PRIMARY KEY DEFAULT true CHECK (id),
            hash text NOT NULL,
            salt text NOT NULL,
            session_key text NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS cms_uploads (
            path text PRIMARY KEY,
            url text NOT NULL,
            content_type text,
            size_bytes integer,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS cms_submissions (
            id bigserial PRIMARY KEY,
            kind text NOT NULL CHECK (kind IN ('contact', 'newsletter')),
            payload jsonb NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS site_visits (
            id bigserial PRIMARY KEY,
            path text NOT NULL,
            referrer text,
            session_id text,
            user_agent text,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_site_visits_created ON site_visits(created_at)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_site_visits_path ON site_visits(path)`);
        await client.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_users (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            full_name text NOT NULL,
            email text NOT NULL UNIQUE,
            phone text,
            company text,
            role text NOT NULL DEFAULT 'client' CHECK (role IN ('client','admin')),
            password_hash text NOT NULL,
            password_salt text NOT NULL,
            is_active boolean NOT NULL DEFAULT true,
            email_verified_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_tokens (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id uuid NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            kind text NOT NULL CHECK (kind IN ('verify','reset','request_access')),
            token_hash text NOT NULL,
            expires_at timestamptz NOT NULL,
            used_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`ALTER TABLE portal_tokens DROP CONSTRAINT IF EXISTS portal_tokens_kind_check`);
        await client.query(`ALTER TABLE portal_tokens ADD CONSTRAINT portal_tokens_kind_check CHECK (kind IN ('verify','reset','request_access'))`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_settings (
            key text PRIMARY KEY,
            value jsonb NOT NULL DEFAULT '{}'::jsonb,
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_quote_requests (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            client_id uuid NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            reference_code text NOT NULL UNIQUE,
            website_type text NOT NULL,
            status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','in_review','quote_sent','accepted','declined','changes_requested','counter_offered','closed')),
            answers jsonb NOT NULL DEFAULT '[]'::jsonb,
            form_schema_version text NOT NULL DEFAULT 'v1',
            submitted_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`ALTER TABLE portal_quote_requests DROP CONSTRAINT IF EXISTS portal_quote_requests_status_check`);
        await client.query(`ALTER TABLE portal_quote_requests ADD CONSTRAINT portal_quote_requests_status_check CHECK (status IN ('draft','submitted','in_review','quote_sent','accepted','declined','changes_requested','counter_offered','closed'))`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_request_files (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            request_id uuid NOT NULL REFERENCES portal_quote_requests(id) ON DELETE CASCADE,
            client_id uuid NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            field_key text,
            storage_path text NOT NULL,
            file_name text NOT NULL,
            mime_type text,
            size_bytes integer NOT NULL DEFAULT 0,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_request_status_history (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            request_id uuid NOT NULL REFERENCES portal_quote_requests(id) ON DELETE CASCADE,
            from_status text,
            to_status text NOT NULL,
            changed_by uuid REFERENCES portal_users(id) ON DELETE SET NULL,
            note text,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_internal_notes (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            entity_type text NOT NULL CHECK (entity_type IN ('request','ticket','project')),
            entity_id uuid NOT NULL,
            author_id uuid REFERENCES portal_users(id) ON DELETE SET NULL,
            body text NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_quotes (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            request_id uuid NOT NULL REFERENCES portal_quote_requests(id) ON DELETE CASCADE,
            version integer NOT NULL DEFAULT 1,
            status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined','superseded')),
            currency text NOT NULL DEFAULT 'NGN',
            subtotal numeric(14,2) NOT NULL DEFAULT 0,
            discount_label text,
            discount_amount numeric(14,2) NOT NULL DEFAULT 0,
            total numeric(14,2) NOT NULL DEFAULT 0,
            terms text,
            valid_until date,
            pdf_path text,
            sent_at timestamptz,
            responded_at timestamptz,
            responded_by uuid REFERENCES portal_users(id) ON DELETE SET NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_quote_line_items (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            quote_id uuid NOT NULL REFERENCES portal_quotes(id) ON DELETE CASCADE,
            title text NOT NULL,
            description text,
            quantity numeric(14,2) NOT NULL DEFAULT 1,
            unit_price numeric(14,2) NOT NULL DEFAULT 0,
            line_total numeric(14,2) NOT NULL DEFAULT 0,
            sort_order integer NOT NULL DEFAULT 0
          )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS portal_quote_messages (
              id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
              quote_id uuid NOT NULL REFERENCES portal_quotes(id) ON DELETE CASCADE,
              author_id uuid REFERENCES portal_users(id) ON DELETE SET NULL,
              body text NOT NULL,
              kind text NOT NULL DEFAULT 'message',
              amount numeric(14,2),
              currency text,
              counter_status text,
              created_at timestamptz NOT NULL DEFAULT now()
            )
          `);
          await client.query(`ALTER TABLE portal_quote_messages ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'message'`);
          await client.query(`ALTER TABLE portal_quote_messages ADD COLUMN IF NOT EXISTS amount numeric(14,2)`);
          await client.query(`ALTER TABLE portal_quote_messages ADD COLUMN IF NOT EXISTS currency text`);
          await client.query(`ALTER TABLE portal_quote_messages ADD COLUMN IF NOT EXISTS counter_status text`);
          await client.query(`
            CREATE TABLE IF NOT EXISTS portal_projects (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            client_id uuid NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            request_id uuid REFERENCES portal_quote_requests(id) ON DELETE SET NULL,
            quote_id uuid REFERENCES portal_quotes(id) ON DELETE SET NULL,
            name text NOT NULL,
            website_type text,
            status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','on_hold','completed')),
            start_date date,
            expected_delivery date,
            live_url text,
            notes text,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_tickets (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            project_id uuid NOT NULL REFERENCES portal_projects(id) ON DELETE CASCADE,
            client_id uuid NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            ticket_number text NOT NULL UNIQUE,
            title text NOT NULL,
            description text NOT NULL,
            priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low','Normal','High','Urgent')),
            category text NOT NULL DEFAULT 'Other',
            status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','waiting_on_client','done','reopened')),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_ticket_messages (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            ticket_id uuid NOT NULL REFERENCES portal_tickets(id) ON DELETE CASCADE,
            author_id uuid REFERENCES portal_users(id) ON DELETE SET NULL,
            body text NOT NULL,
            is_internal boolean NOT NULL DEFAULT false,
            is_system_event boolean NOT NULL DEFAULT false,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_ticket_attachments (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            ticket_id uuid NOT NULL REFERENCES portal_tickets(id) ON DELETE CASCADE,
            message_id uuid REFERENCES portal_ticket_messages(id) ON DELETE SET NULL,
            client_id uuid NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            storage_path text NOT NULL,
            file_name text NOT NULL,
            mime_type text,
            size_bytes integer NOT NULL DEFAULT 0,
            uploaded_by uuid REFERENCES portal_users(id) ON DELETE SET NULL,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_notifications (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id uuid NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
            type text NOT NULL,
            title text NOT NULL,
            body text,
            link text,
            is_read boolean NOT NULL DEFAULT false,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS portal_audit (
            id bigserial PRIMARY KEY,
            entity_type text NOT NULL,
            entity_id text NOT NULL,
            action text NOT NULL,
            actor_id uuid REFERENCES portal_users(id) ON DELETE SET NULL,
            details jsonb NOT NULL DEFAULT '{}'::jsonb,
            created_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_users_email ON portal_users(email)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_requests_client ON portal_quote_requests(client_id, created_at DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_requests_status ON portal_quote_requests(status, created_at DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_quotes_request ON portal_quotes(request_id, version DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_projects_client ON portal_projects(client_id, created_at DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_tickets_client ON portal_tickets(client_id, updated_at DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_tickets_status ON portal_tickets(status, updated_at DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_notifications_user ON portal_notifications(user_id, is_read, created_at DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_portal_tokens_hash ON portal_tokens(token_hash, kind, used_at)`);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

async function query(text, params = []) {
  await ensureSchema();
  return getPool().query(text, params);
}

async function getKV(key) {
  const result = await query("SELECT value FROM cms_kv WHERE key = $1", [key]);
  return result.rows[0] ? result.rows[0].value : null;
}

async function setKV(key, value) {
  await query(
    `INSERT INTO cms_kv (key, value, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

async function getAdmin() {
  const result = await query(
    "SELECT hash, salt, session_key FROM cms_admin WHERE id = true",
  );
  const row = result.rows[0];
  if (!row) return null;
  return { hash: row.hash, salt: row.salt, sessionKey: row.session_key };
}

async function setAdmin(record) {
  await query(
    `INSERT INTO cms_admin (id, hash, salt, session_key, updated_at)
     VALUES (true, $1, $2, $3, now())
     ON CONFLICT (id) DO UPDATE
       SET hash = EXCLUDED.hash,
           salt = EXCLUDED.salt,
           session_key = EXCLUDED.session_key,
           updated_at = now()`,
    [record.hash, record.salt, record.sessionKey],
  );
}

async function addUpload(path, url, contentType, sizeBytes) {
  await query(
    `INSERT INTO cms_uploads (path, url, content_type, size_bytes)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (path) DO UPDATE
       SET url = EXCLUDED.url,
           content_type = EXCLUDED.content_type,
           size_bytes = EXCLUDED.size_bytes`,
    [path, url, contentType || null, Number(sizeBytes) || 0],
  );
}

async function getUpload(path) {
  const result = await query("SELECT * FROM cms_uploads WHERE path = $1", [path]);
  return result.rows[0] || null;
}

async function addSubmission(kind, payload) {
  await query(
    "INSERT INTO cms_submissions (kind, payload) VALUES ($1, $2::jsonb)",
    [kind, JSON.stringify(payload)],
  );
}

module.exports = {
  addSubmission,
  addUpload,
  configured,
  ensureSchema,
  getAdmin,
  getKV,
  getUpload,
  query,
  setAdmin,
  setKV,
};
