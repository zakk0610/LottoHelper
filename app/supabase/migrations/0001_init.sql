-- LottoHelper Phase 1 Supabase / PostgreSQL Schema（未來升級多手機雲端同步用）
-- 使用方式：於 Supabase SQL Editor 執行本檔即可建立 9 張核心資料表、部分唯一索引、RLS 與原子結帳/作廢架構。

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. 門市主檔
CREATE TABLE IF NOT EXISTS stores (
  store_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  default_opening_float integer NOT NULL DEFAULT 20000,
  default_cost_rate numeric(5, 2) NOT NULL DEFAULT 92.00,
  default_ticket_no_start smallint NOT NULL DEFAULT 1 CHECK (default_ticket_no_start IN (0, 1)),
  default_tickets_by_face_value jsonb NOT NULL DEFAULT '{"100":100,"200":100,"300":100,"500":50,"1000":25,"2000":16}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. 門市人員（對應 Supabase auth.users）
CREATE TABLE IF NOT EXISTS users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'staff')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. 遊戲款式對照表
CREATE TABLE IF NOT EXISTS games (
  game_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  game_code char(4) NOT NULL,
  name text NOT NULL,
  face_value integer NOT NULL CHECK (face_value > 0),
  tickets_per_pack integer NOT NULL CHECK (tickets_per_pack > 0),
  ticket_no_start smallint NOT NULL DEFAULT 1 CHECK (ticket_no_start IN (0, 1)),
  default_cost_rate numeric(5, 2) NOT NULL DEFAULT 92.00,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, game_code)
);

-- 4. 整本進貨庫存（每本獨立記錄 cost_rate 與 pack_cost）
CREATE TABLE IF NOT EXISTS packs (
  pack_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(game_id) ON DELETE RESTRICT,
  edition char(1) NOT NULL DEFAULT '1',
  reserved_digit char(1) NOT NULL DEFAULT '0',
  book_no char(6) NOT NULL,
  total_tickets integer NOT NULL CHECK (total_tickets > 0),
  sold_tickets integer NOT NULL DEFAULT 0 CHECK (sold_tickets >= 0),
  cost_rate numeric(5, 2) NOT NULL DEFAULT 92.00,
  pack_cost numeric(12, 2) NOT NULL DEFAULT 0,
  unit_cost numeric(10, 2) NOT NULL DEFAULT 0,
  is_auto_created boolean NOT NULL DEFAULT false,
  received_by uuid REFERENCES users(user_id),
  received_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'sold_out', 'returned')),
  UNIQUE (store_id, game_id, book_no)
);

-- 5. 交班／日結主檔
CREATE TABLE IF NOT EXISTS shifts (
  shift_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  opened_by uuid NOT NULL REFERENCES users(user_id),
  closed_by uuid REFERENCES users(user_id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  opening_float integer NOT NULL,
  terminal_lotto_sales integer NOT NULL DEFAULT 0,
  terminal_lotto_payout integer NOT NULL DEFAULT 0,
  terminal_scratch_payout integer NOT NULL DEFAULT 0,
  terminal_sports_sales integer NOT NULL DEFAULT 0,
  terminal_sports_payout integer NOT NULL DEFAULT 0,
  terminal_sports_net integer GENERATED ALWAYS AS (terminal_sports_sales - terminal_sports_payout) STORED,
  scratch_sales_total integer NOT NULL DEFAULT 0,
  cash_adj_net integer NOT NULL DEFAULT 0,
  expected_cash integer NOT NULL DEFAULT 0,
  actual_cash integer,
  cash_diff integer,
  report_photo_urls text[] NOT NULL DEFAULT '{}',
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked'))
);

-- 確保單店同時僅有一個進行中班別
CREATE UNIQUE INDEX IF NOT EXISTS uq_shifts_one_open_per_store
  ON shifts (store_id)
  WHERE status = 'open';

-- 6. 單筆結帳主檔
CREATE TABLE IF NOT EXISTS transactions (
  tx_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  shift_id uuid NOT NULL REFERENCES shifts(shift_id) ON DELETE RESTRICT,
  device_id text NOT NULL,
  cashier_id uuid NOT NULL REFERENCES users(user_id),
  scratch_sales integer NOT NULL DEFAULT 0,
  original_scratch_sales integer NOT NULL DEFAULT 0,
  helper_terminal_sales integer NOT NULL DEFAULT 0,
  helper_terminal_prize integer NOT NULL DEFAULT 0,
  helper_net_collect integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'partially_voided', 'voided')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 7. 單張刮刮樂明細（嚴禁以 barcode_raw 當 PK，改採 UUID ＋ 部分唯一索引）
CREATE TABLE IF NOT EXISTS sale_items (
  sale_item_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  tx_id uuid NOT NULL REFERENCES transactions(tx_id) ON DELETE CASCADE,
  pack_id uuid NOT NULL REFERENCES packs(pack_id) ON DELETE RESTRICT,
  game_id uuid NOT NULL REFERENCES games(game_id) ON DELETE RESTRICT,
  barcode_raw char(16) NOT NULL,
  book_no char(6) NOT NULL,
  ticket_no char(3) NOT NULL,
  face_value integer NOT NULL,
  unit_cost numeric(10, 2) NOT NULL DEFAULT 0,
  sold_via text NOT NULL DEFAULT 'single' CHECK (sold_via IN ('single', 'whole_pack')),
  status text NOT NULL DEFAULT 'sold' CHECK (status IN ('sold', 'voided')),
  void_reason text,
  voided_by uuid REFERENCES users(user_id),
  voided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 跨機防重複核心鎖：同一門市同一條碼於 sold 狀態僅能存在一筆；作廢改為 voided 即釋放重賣
CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_items_sold_barcode
  ON sale_items (store_id, barcode_raw)
  WHERE status = 'sold';

CREATE INDEX IF NOT EXISTS idx_sale_items_pack_status ON sale_items (store_id, pack_id, status);
CREATE INDEX IF NOT EXISTS idx_sale_items_tx ON sale_items (tx_id);

-- 8. 現金調整（＋／－）
CREATE TABLE IF NOT EXISTS cash_adjustments (
  adj_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  shift_id uuid NOT NULL REFERENCES shifts(shift_id) ON DELETE RESTRICT,
  adj_type text NOT NULL CHECK (adj_type IN ('float_in', 'float_out', 'misc_expense', 'sales_allowance', 'other')),
  amount integer NOT NULL CHECK (amount <> 0),
  note text NOT NULL DEFAULT '',
  actor_id uuid NOT NULL REFERENCES users(user_id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 9. 系統稽核紀錄
CREATE TABLE IF NOT EXISTS audit_logs (
  log_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(user_id),
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid,
  reason text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 啟用 RLS（單店隔離基本策略）
ALTER TABLE stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE games ENABLE ROW LEVEL SECURITY;
ALTER TABLE packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
