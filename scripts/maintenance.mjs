import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { today, addDays, aggregate, validSummary } from '../core.js';
import { pathToFileURL } from 'node:url';

/**
 * Safe maintenance policy:
 * - Dry-run is the default.
 * - No project is selected implicitly.
 * - Apply requires --project and an exact --confirm-project match.
 * - Archiving follows the app's 15-day cutoff.
 * - Orders, payment records, recovery data, grants, ledgers and quotas are never deleted.
 */

export function parseArgs(args = []) {
  const options = { apply: false, projectId: null, confirmedProject: null, explicitDryRun: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--apply') options.apply = true;
    else if (arg === '--dry-run') options.explicitDryRun = true;
    else if (arg === '--project') {
      options.projectId = args[++i] || null;
      if (!options.projectId || options.projectId.startsWith('--')) throw new Error('--project necesita un identificador.');
    } else if (arg === '--confirm-project') {
      options.confirmedProject = args[++i] || null;
      if (!options.confirmedProject || options.confirmedProject.startsWith('--')) throw new Error('--confirm-project necesita el identificador exacto.');
    } else {
      throw new Error('Argumento no reconocido: ' + arg);
    }
  }
  if (options.apply && options.explicitDryRun) throw new Error('No combines --apply y --dry-run.');
  if (options.apply && (!options.projectId || options.confirmedProject !== options.projectId)) {
    throw new Error('Para escribir se exige --project ID y --confirm-project ID con el mismo identificador exacto.');
  }
  if (!options.apply && options.confirmedProject) throw new Error('--confirm-project solo se admite junto a --apply.');
  return options;
}

export function archiveCandidates(days, cutoff) {
  return days
    .filter(day => typeof day.date === 'string' && day.date <= cutoff && day.archived !== true && day.archiving !== true)
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function archiveDate(db, date) {
  const dayRef = db.collection('days').doc(date);
  const orderQuery = db.collection('orders').where('date', '==', date);
  const statsRef = db.collection('statistics').doc(date);

  return db.runTransaction(async tx => {
    const [daySnap, orderSnap, statsSnap] = await Promise.all([
      tx.get(dayRef),
      tx.get(orderQuery),
      tx.get(statsRef)
    ]);
    if (!daySnap.exists) return false;

    const dayData = daySnap.data();
    if (dayData.archived === true || dayData.archiving === true) return false;

    const orders = orderSnap.docs.map(doc => doc.data());
    const summary = aggregate(orders, dayData.products || {});

    const completeSummary = { date, ...summary };
    if (!validSummary(completeSummary, date)) throw new Error('Resumen calculado no verificable: ' + date);
    if (statsSnap.exists) {
      if (!validSummary(statsSnap.data(), date)) throw new Error('Resumen existente no verificable: ' + date);
    } else {
      tx.create(statsRef, {
        ...completeSummary,
        ordersRetained: orders.length,
        retentionPolicy: 'retain-orders-and-ledger-v1',
        archivedAt: FieldValue.serverTimestamp()
      });
    }

    tx.update(dayRef, {
      open: false,
      archiving: false,
      archived: true,
      archivedAt: FieldValue.serverTimestamp(),
      archivePolicy: 'retain-orders-and-ledger-v1',
      archiveSnapshot: {
        open: dayData.open === true,
        archived: dayData.archived === true,
        archiving: dayData.archiving === true
      }
    });
    return true;
  });
}

export async function runMaintenance({ args = [], db = null, now = new Date(), log = console.log } = {}) {
  const options = parseArgs(args);

  if (!options.projectId) {
    log('MODO DRY-RUN. No se ha indicado --project; no se conecta a Firebase y no se realiza ninguna escritura.');
    log('Para consultar el listado: node scripts/maintenance.mjs --project ID');
    log('Para aplicar el archivado reversible: node scripts/maintenance.mjs --project ID --apply --confirm-project ID');
    return { mode: 'dry-run', projectId: null, candidates: [], writes: 0 };
  }
  if (!db) throw new Error('No hay conexión Firestore disponible para el proyecto indicado.');

  const cutoff = addDays(today(now), -15);
  const snapshot = await db.collection('days').where('date', '<=', cutoff).get();
  const candidates = archiveCandidates(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })), cutoff);

  log(`Proyecto: ${options.projectId} · criterio de la app: fecha <= ${cutoff} (15 días)`);
  log(`Fechas candidatas: ${candidates.length}`);
  for (const day of candidates) log(`- ${day.date}${day.open ? ' · abierta (se cerrará al archivar)' : ''}`);

  if (!options.apply) {
    log('DRY-RUN terminado: solo lecturas; no se ha modificado ningún documento.');
    return { mode: 'dry-run', projectId: options.projectId, cutoff, candidates: candidates.map(day => day.date), writes: 0 };
  }

  let archived = 0;
  for (const day of candidates) {
    if (await archiveDate(db, day.date)) {
      archived += 1;
      log(`Archivada de forma reversible: ${day.date} · pedidos y movimientos conservados.`);
    }
  }
  log(`Archivado terminado: ${archived} fechas. No se ha eliminado ningún pedido ni movimiento económico.`);
  return { mode: 'apply', projectId: options.projectId, cutoff, archived, writes: archived };
}

async function main() {
  const args = process.argv.slice(2);
  const options = parseArgs(args);
  if (!options.projectId) {
    await runMaintenance({ args });
    return;
  }
  const app = initializeApp({ credential: applicationDefault(), projectId: options.projectId });
  try {
    await runMaintenance({ args, db: getFirestore(app) });
  } finally {
    await app.delete();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('Mantenimiento detenido sin continuar:', error.message);
    process.exitCode = 1;
  });
}
