import type {Session} from '../../modules/operator-auth/index.mjs'
import {sha,type Staff} from './model'

const columns='id,name,email,payroll_id,role,active,version,position,rate_cents,site'
const values=(row:Staff)=>[row.id,row.name,row.email,row.payroll_id,row.role,row.active,row.version,row.position,row.rate_cents,row.site]

export function saveStaffRecord(db:D1Database,row:Staff) {
 return db.prepare(`INSERT INTO l_staff(${columns}) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,email=excluded.email,payroll_id=excluded.payroll_id,role=excluded.role,active=excluded.active,version=excluded.version,position=excluded.position,rate_cents=excluded.rate_cents,site=excluded.site`).bind(...values(row))
}

/** Create once, with the live member session and erasure checked in the same write. */
export async function admitOperatorStaff(db:D1Database,session:Session,email:string) {
 if(await db.prepare('SELECT 1 FROM l_staff WHERE email=?').bind(email).first())return
 const row:Staff={id:crypto.randomUUID(),name:session.operator.displayName||email,email,payroll_id:null,role:'staff',active:1,version:1,position:null,rate_cents:null,site:null,erased_at:null}
 await db.prepare(`INSERT INTO l_staff(${columns})
  SELECT ?,?,?,?,?,?,?,?,?,?
  WHERE EXISTS(SELECT 1 FROM oa_first_run WHERE singleton=1)
    AND NOT EXISTS(SELECT 1 FROM l_erasure_journal WHERE identity_hash=?)
    AND EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id
      WHERE s.id=? AND o.id=? AND o.email=? COLLATE NOCASE AND o.role='member' AND o.status='active'
        AND s.kind='native' AND s.operator_version=o.version AND s.revoked_at IS NULL AND s.expires_at>?)
  ON CONFLICT(email) DO NOTHING`).bind(...values(row),await sha(email),session.id,session.operator.id,email,Date.now()).run()
}
