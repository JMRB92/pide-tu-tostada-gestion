import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { archiveCandidates, parseArgs, runMaintenance } from '../scripts/maintenance.mjs';

test('sin argumentos: dry-run, sin proyecto, sin conexión ni escrituras', async () => {
  let touched = 0;
  const db = {
    collection() { touched += 1; throw new Error('No debe conectarse'); },
    runTransaction() { touched += 1; throw new Error('No debe escribir'); }
  };
  const logs = [];
  const result = await runMaintenance({ args: [], db, log: message => logs.push(message) });
  assert.equal(result.mode, 'dry-run');
  assert.equal(result.projectId, null);
  assert.equal(result.writes, 0);
  assert.equal(touched, 0);
  assert.match(logs[0], /no se conecta a Firebase/);
});

test('dry-run con proyecto: lista fechas antiguas y no abre transacciones', async () => {
  let transactions = 0;
  const db = {
    collection(name) {
      assert.equal(name, 'days');
      return {
        where(field, operator, cutoff) {
          assert.equal(field, 'date');
          assert.equal(operator, '<=');
          assert.equal(cutoff, '2026-12-09');
          return {
            async get() {
              return { docs: [
                { id: 'old', data: () => ({ date: '2026-12-01', open: false }) },
                { id: 'already', data: () => ({ date: '2026-12-02', archived: true }) },
                { id: 'pending', data: () => ({ date: '2026-12-03', archiving: true }) },
                { id: 'recent', data: () => ({ date: '2026-12-10', open: false }) }
              ] };
            }
          };
        }
      };
    },
    async runTransaction() { transactions += 1; throw new Error('Dry-run no puede escribir'); }
  };
  const result = await runMaintenance({
    args: ['--project', 'demo-tostada'],
    db,
    now: new Date('2026-12-24T12:00:00Z'),
    log: () => {}
  });
  assert.deepEqual(result.candidates, ['2026-12-01']);
  assert.equal(result.writes, 0);
  assert.equal(transactions, 0);
});

test('apply exige confirmación escrita del mismo proyecto', () => {
  assert.throws(() => parseArgs(['--apply', '--project', 'pide-tu-tostada']), /confirm-project/);
  assert.throws(() => parseArgs(['--apply', '--project', 'pide-tu-tostada', '--confirm-project', 'otro']), /mismo identificador/);
  assert.doesNotThrow(() => parseArgs(['--apply', '--project', 'pide-tu-tostada', '--confirm-project', 'pide-tu-tostada']));
});

test('el plan conserva solo fechas vencidas no archivadas', () => {
  const result = archiveCandidates([
    { date: '2026-12-05', archived: false },
    { date: '2026-12-01', archived: false },
    { date: '2026-12-02', archiving: true },
    { date: '2026-12-03', archived: true },
    { date: '2026-12-12', archived: false }
  ], '2026-12-09');
  assert.deepEqual(result.map(x => x.date), ['2026-12-01', '2026-12-05']);
});

test('la PWA de gestión consulta y activa la última versión al abrir', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const worker = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(html, /registration\.update\(\)/);
  assert.match(html, /updateViaCache:'none'/);
  assert.match(html, /controllerchange/);
  assert.match(html, /Gestión v1\.10/);
  assert.match(worker, /CACHE=PREFIX\+'110'/);
  assert.match(worker, /skipWaiting\(\)/);
});

test('ejecutar el CLI sin argumentos termina en dry-run sin proyecto ni escrituras', () => {
  const result = spawnSync(process.execPath, ['scripts/maintenance.mjs'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /MODO DRY-RUN/);
  assert.match(result.stdout, /no se conecta a Firebase/);
  assert.doesNotMatch(result.stdout, /Archivado terminado/);
});

test('el mantenimiento no contiene operaciones de borrado de documentos', () => {
  const source = readFileSync(new URL('../scripts/maintenance.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /deleteDoc|deleteAll|tx\.delete\(|batch\.delete\(/);
  assert.doesNotMatch(source, /projectId\s*:\s*['"]/);
  assert.match(source, /confirmedProject !== options\.projectId/);
});
