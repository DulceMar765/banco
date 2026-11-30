import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { prisma } from '../src/lib/prisma.js';
import {
  ensureActiveProductRequirements,
  ensureSupervisorSeedCustomers
} from './seed-support.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function findMysqlBin(): string | null {
  const candidates = [
    'mysql',
    'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysql.exe',
    'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysql.exe',
    'C:\\Program Files (x86)\\MySQL\\MySQL Server 8.0\\bin\\mysql.exe',
    'C:\\xampp\\mysql\\bin\\mysql.exe'
  ];

  for (const bin of candidates) {
    try {
      if (bin === 'mysql') {
        execSync('mysql --version', { stdio: 'ignore' });
        return 'mysql';
      }
      if (fs.existsSync(bin)) {
        return `"${bin}"`;
      }
    } catch {
      // Continuar buscando
    }
  }
  return null;
}

/**
 * Migración no destructiva para bases cooperativa_financiera existentes.
 * Conserva todos los datos actuales y sincroniza enums, columnas JSON y triggers
 * requeridos por la batería AUD-001 a AUD-007.
 */
async function main() {
  console.log('🔧 Aplicando migración no destructiva sobre cooperativa_financiera...');

  // 1. Extender enum customers.status sin perder filas actuales
  await prisma.$executeRawUnsafe(`
    ALTER TABLE customers
      MODIFY COLUMN status ENUM('ACTIVE','PENDING','REJECTED','INACTIVE','BLOCKED')
      NOT NULL DEFAULT 'ACTIVE'
  `);
  console.log('✅ customers.status sincronizado (ACTIVE, PENDING, REJECTED, INACTIVE, BLOCKED).');

  // 2. Agregar columna settings_json en branches si aún no existe
  const cols = await prisma.$queryRawUnsafe<Array<{ cnt: bigint | number }>>(`
    SELECT COUNT(*) AS cnt
      FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'branches'
       AND COLUMN_NAME = 'settings_json'
  `);
  if (Number(cols[0]?.cnt || 0) === 0) {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE branches
        ADD COLUMN settings_json JSON NULL AFTER is_active
    `);
    console.log('✅ Columna branches.settings_json agregada.');
  } else {
    console.log('ℹ️ Columna branches.settings_json ya existe.');
  }

  await ensureSupervisorSeedCustomers();
  await ensureActiveProductRequirements();
  console.log('✅ Semillas de supervisión y requisitos de productos sincronizados.');

  // 3. Actualizar triggers mediante cliente mysql (MySQL no soporta CREATE TRIGGER en prepared statements de Prisma)
  const dbUrl = process.env.DATABASE_URL || '';
  const match = dbUrl.match(/^mysql:\/\/([^:]+)(?::([^@]*)?)?@([^:/]+)(?::(\d+))?\/([^?]+)?/);
  const mysqlBin = findMysqlBin();

  if (!match || !mysqlBin) {
    console.warn('⚠️ No se localizó mysql.exe o DATABASE_URL válido para reinstalar triggers.');
    return;
  }

  const [, rawUser, rawPass, host, port = '3306', database = 'cooperativa_financiera'] = match;
  const user = decodeURIComponent(rawUser);
  const password = rawPass ? decodeURIComponent(rawPass) : '';

  const triggerSql = `
USE \`${database}\`;
SET NAMES utf8mb4;

DELIMITER $$

DROP TRIGGER IF EXISTS trg_accounts_before_insert$$
CREATE TRIGGER trg_accounts_before_insert
BEFORE INSERT ON accounts
FOR EACH ROW
BEGIN
    DECLARE v_customer_status VARCHAR(12);
    DECLARE v_product_type VARCHAR(30);
    DECLARE v_product_active BOOLEAN;
    SELECT status INTO v_customer_status FROM customers WHERE id = NEW.customer_id;
    SELECT product_type, is_active INTO v_product_type, v_product_active
      FROM financial_products WHERE id = NEW.product_id;
    IF v_customer_status NOT IN ('ACTIVE','PENDING') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo se puede abrir cuenta a un socio activo o en proceso de alta';
    END IF;
    IF v_product_type <> 'DEPOSIT_ACCOUNT' OR v_product_active = FALSE THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La cuenta debe usar un producto de depósito activo';
    END IF;
    IF NEW.balance <> 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La cuenta debe abrir con saldo cero; use un depósito para fondearla';
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_accounts_after_update$$
CREATE TRIGGER trg_accounts_after_update
AFTER UPDATE ON accounts
FOR EACH ROW
BEGIN
    IF OLD.balance <> NEW.balance OR OLD.status <> NEW.status OR NOT (OLD.closed_at <=> NEW.closed_at) THEN
        CALL sp_audit_write(
          'accounts', CAST(NEW.id AS CHAR), 'UPDATE',
          JSON_OBJECT('balance',OLD.balance,'status',OLD.status,'closed_at',OLD.closed_at),
          JSON_OBJECT('balance',NEW.balance,'status',NEW.status,'closed_at',NEW.closed_at),
          @app_user_id
        );
    END IF;
    IF OLD.status <> NEW.status THEN
        IF NEW.status = 'BLOCKED' AND NOT EXISTS (
            SELECT 1 FROM accounts
             WHERE customer_id = NEW.customer_id AND status = 'ACTIVE'
        ) THEN
            UPDATE customers
               SET status = 'BLOCKED'
             WHERE id = NEW.customer_id
               AND status NOT IN ('BLOCKED', 'REJECTED');
            UPDATE app_users
               SET is_enabled = FALSE
             WHERE customer_id = NEW.customer_id
               AND is_enabled = TRUE;
        ELSEIF NEW.status = 'ACTIVE' THEN
            UPDATE customers
               SET status = 'ACTIVE'
             WHERE id = NEW.customer_id
               AND status = 'BLOCKED';
            UPDATE app_users
               SET is_enabled = TRUE
             WHERE customer_id = NEW.customer_id
               AND is_enabled = FALSE;
        END IF;
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_promotions_after_insert$$
CREATE TRIGGER trg_promotions_after_insert
AFTER INSERT ON promotions
FOR EACH ROW
BEGIN
    CALL sp_audit_write(
      'promotions', CAST(NEW.id AS CHAR), 'INSERT', NULL,
      JSON_OBJECT('title',NEW.title,'starts_at',NEW.starts_at,'ends_at',NEW.ends_at,
                  'status',NEW.status,'created_by_user_id',NEW.created_by_user_id),
      COALESCE(@app_user_id, NEW.created_by_user_id)
    );
END$$

DROP TRIGGER IF EXISTS trg_promotions_after_update$$
CREATE TRIGGER trg_promotions_after_update
AFTER UPDATE ON promotions
FOR EACH ROW
BEGIN
    CALL sp_audit_write(
      'promotions', CAST(NEW.id AS CHAR), 'UPDATE',
      JSON_OBJECT('title',OLD.title,'starts_at',OLD.starts_at,'ends_at',OLD.ends_at,'status',OLD.status),
      JSON_OBJECT('title',NEW.title,'starts_at',NEW.starts_at,'ends_at',NEW.ends_at,'status',NEW.status),
      COALESCE(@app_user_id, NEW.created_by_user_id)
    );
END$$

DROP TRIGGER IF EXISTS trg_product_application_type$$
CREATE TRIGGER trg_product_application_type
BEFORE INSERT ON product_applications
FOR EACH ROW
BEGIN
    DECLARE v_type VARCHAR(30);
    DECLARE v_active BOOLEAN;
    SELECT product_type, is_active INTO v_type, v_active FROM financial_products WHERE id = NEW.product_id;
    IF v_type NOT IN ('INVESTMENT','INSURANCE','DEPOSIT_ACCOUNT') OR v_active = FALSE THEN
        SIGNAL SQLSTATE '45000'
          SET MESSAGE_TEXT = 'Seleccione un producto activo de ahorro, inversión o seguro; los préstamos usan loan_applications';
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_product_application_type_update$$
CREATE TRIGGER trg_product_application_type_update
BEFORE UPDATE ON product_applications
FOR EACH ROW
BEGIN
    DECLARE v_type VARCHAR(30);
    SELECT product_type INTO v_type FROM financial_products WHERE id = NEW.product_id;
    IF v_type NOT IN ('INVESTMENT','INSURANCE','DEPOSIT_ACCOUNT') THEN
        SIGNAL SQLSTATE '45000'
          SET MESSAGE_TEXT = 'Las solicitudes de producto no pueden cambiar a un producto de préstamo';
    END IF;
END$$

DELIMITER ;
`;

  execSync(`${mysqlBin} -h ${host} -P ${port} -u "${user}" --default-character-set=utf8mb4`, {
    input: triggerSql,
    stdio: ['pipe', 'inherit', 'inherit'],
    shell: true,
    env: {
      ...process.env,
      ...(password ? { MYSQL_PWD: password } : {})
    }
  });

  // 4. Sincronizar account_number_sequences ('ACCOUNT') por encima del sufijo máximo en accounts
  const maxRows = await prisma.$queryRawUnsafe<Array<{ max_suffix: bigint | number | null }>>(`
    SELECT MAX(CAST(SUBSTRING(account_number, 6) AS UNSIGNED)) AS max_suffix
      FROM accounts
     WHERE account_number REGEXP '^CTA[0-9]{12,}$'
  `);
  const maxSuffix = Number(maxRows[0]?.max_suffix || 0);
  const currentSeq = await prisma.account_number_sequences.findUnique({
    where: { sequence_name: 'ACCOUNT' }
  });
  const minNextValue = BigInt(Math.max(maxSuffix + 1, 1));
  if (!currentSeq) {
    await prisma.account_number_sequences.create({
      data: { sequence_name: 'ACCOUNT', next_value: minNextValue }
    });
  } else if (currentSeq.next_value < minNextValue) {
    await prisma.account_number_sequences.update({
      where: { sequence_name: 'ACCOUNT' },
      data: { next_value: minNextValue }
    });
  }

  console.log('✅ Triggers de cuentas, product_applications, promociones y secuencia ACCOUNT actualizados.');
  console.log('🎉 Migración no destructiva completada con éxito.');
}

main()
  .catch((err) => {
    console.error('❌ Error en migración no destructiva:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
