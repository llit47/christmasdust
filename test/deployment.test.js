import test from 'node:test';
import { PlayerStatsStore } from '../src/storage/player-stats.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, readlink, rm, chmod, stat, rename, readdir, utimes } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
// Exercise the real transaction script with temporary paths and fake OS/network commands.
// This validates rollback logic, not a real systemd installation or package download.
const legacy = { strong: ['christmas', 'xmas', 'santa', 'noel', 'weihnacht', 'swieta'],
  weak: ['winter', 'snow', 'snowy'], include: ['8.8.8.8:27015'], exclude: ['1.1.1.1:27016'] };
const legacyBytes = `${JSON.stringify(legacy, null, 2)}\n`;
const releases = ['20251001T010000-111111111111-aaaaaaaa', '20251002T010000-222222222222-bbbbbbbb',
  '20251003T010000-333333333333-cccccccc', '20251003T010000-333333333333-dddddddd'];
const foreign = ['staging.12345678', 'backup', '20251004T010000-444444444444-eeeeeeee.bak'];
const linked = '20251005T010000-555555555555-ffffffff';
const candidateRevision = '0123456789abcdef0123456789abcdef01234567';
async function transaction(t, failure = '', initialSnapshot = true, detectionBytes = legacyBytes, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'christmasdust-deploy-')); t.after(() => rm(dir, { recursive: true, force: true }));
  for (const sub of ['root/releases', 'root/node/bin', 'etc', 'lib', 'bin', 'fixture/config', 'fixture/src/config', 'fixture/src/services', 'fixture/src/utils', 'fixture/src/storage', 'fixture/scripts']) await mkdir(join(dir, sub), { recursive: true });
  await chmod(join(dir, 'etc'), 0o750);
  const releaseDir = join(dir, 'root/releases');
  const old = join(releaseDir, options.retention ? releases[0] : 'previous');
  if (options.retention) {
    for (const name of [...releases, ...foreign]) await mkdir(join(releaseDir, name));
    await writeFile(join(releaseDir, releases[1], 'REVISION'), 'older');
    await writeFile(join(dir, 'root/node/keep'), 'protected');
    await symlink(join(dir, 'root/node'), join(releaseDir, linked));
    await symlink(join(dir, 'root/node'), join(releaseDir, releases[1], 'nested'));
    await utimes(join(releaseDir, releases[1]), 2000000000, 2000000000);
    await utimes(join(releaseDir, releases[3]), 1000000000, 1000000000);
  } else await mkdir(old);
  await symlink(old, join(dir, 'root/current'));
  if (failure === 'stale-link') await symlink(old, join(dir, 'root/next-link'));
  await writeFile(join(dir, 'root/node/bin/node'), `#!/bin/bash
if [[ $1 == -e && $2 == *fs.fsyncSync* ]]; then
  for path in "${'${@:3}'}"; do printf 'fsync:%s\n' "$path" >> "$DEPLOY_TEST_DIR/events"; done
  if [[ $DEPLOY_TEST_FAILURE == restore-fsync && $3 == *.restore.* ]]; then exit 46; fi
  if [[ $DEPLOY_TEST_FAILURE == after-backup && -f $DEPLOY_TEST_BACKUP_PATH && $3 == "${'${DEPLOY_TEST_BACKUP_PATH%/*}'}" ]]; then exit 46; fi
fi
exec ${process.execPath} "$@"
`, { mode: 0o755 });
  await writeFile(join(old, 'REVISION'), 'old');
  if (initialSnapshot) await writeFile(join(dir, 'lib/snapshot.json'), 'previous-snapshot');
  const defaultPath = join(dir, 'etc/detection.json');
  const detectionPath = options.customPath ? join(dir, 'custom/detection.json') : defaultPath;
  if (options.customPath) { await mkdir(dirname(detectionPath)); await chmod(dirname(detectionPath), 0o750); }
  await writeFile(join(dir, 'etc/channel'), 'main');
  const ratingsPath = join(dir, 'lib', options.customRatingsPath ? 'operator-ratings.sqlite' : 'ratings.sqlite');
  const statsPath = join(dir, 'lib', options.customStatsPath ? 'operator-stats.sqlite' : 'player-stats.sqlite');
  const stats = new PlayerStatsStore(statsPath); stats.record('8.8.8.8:27015', 17); stats.close();
  const originalEnv = `HOST=127.0.0.1\nPORT=3001\nDETECTION_PATH=${options.configuredPath ?? detectionPath}\n${options.customRatingsPath ? `RATINGS_PATH=${ratingsPath}\n` : ''}${options.customStatsPath ? `STATS_PATH=${statsPath}\n` : ''}`;
  await writeFile(join(dir, 'etc/christmasdust.env'), originalEnv, { mode: 0o640 });
  await writeFile(detectionPath, detectionBytes); await chmod(detectionPath, 0o640);
  if (options.defaultBytes !== undefined) await writeFile(defaultPath, options.defaultBytes);
  const backupPath = join(dirname(detectionPath), 'rollback', `${basename(detectionPath, '.json')}-v1.json`);
  if (options.initialBackupBytes !== undefined) {
    await mkdir(dirname(backupPath), { mode: 0o700 });
    await writeFile(backupPath, options.initialBackupBytes, { mode: 0o640 });
  }
  await writeFile(join(dir, 'fixture/package.json'), '{"type":"module"}');
  for (const file of ['src/config/index.js', 'src/config/detection.js', 'src/utils/address.js', 'src/storage/ratings.js', 'src/storage/player-stats.js', 'config/christmas-maps.json', 'scripts/migrate-detection.js', 'scripts/resolve-detection.js'])
    await writeFile(join(dir, 'fixture', file), (await readFile(new URL(`../${file}`, import.meta.url), 'utf8')).replaceAll('/var/lib/christmasdust', join(dir, 'lib')));
  if (failure === 'validation') await writeFile(join(dir, 'fixture/config/christmas-maps.json'), '{"strong":["duplicate"],"probable":["duplicate"]}');
  await writeFile(join(dir, 'fixture/src/services/geoip.js'), 'export const loadGeoip=async()=>()=>({});');
  await writeFile(join(dir, 'fixture/scripts/christmasdust'), '#!/bin/bash\nexit 0\n');
  const mocks = {
    df: `[[ $1 == -k && $2 == --output=avail && $3 == -- && $4 == "$DEPLOY_TEST_DIR/root/releases" ]]
case "$DEPLOY_TEST_FAILURE" in
  low-space) printf 'Avail\\n40959\\n' ;;
  bad-df) printf 'Avail\\nunknown\\n' ;;
  failed-df) exit 1 ;;
  post-df)
    if [[ -f "$DEPLOY_TEST_DIR/lock" ]]; then exit 1; fi
    printf 'Avail\\n40960\\n' ;;
  *) printf 'Avail\\n   40960\\n' ;;
esac`,
    runuser: 'shift 3; exec "$@"',
    git: 'if [[ $1 == clone ]]; then cp -a "$DEPLOY_TEST_DIR/fixture" "${@: -1}"; else echo candidate; fi',
    npm: '[[ $DEPLOY_TEST_FAILURE != prepare ]]',
    chown: 'exit 0',
    sleep: 'exit 0',
    sync: 'printf \'sync:%s\\n\' "$*" >> "$DEPLOY_TEST_DIR/events"; exec /usr/bin/sync "$@"',
    mv: 'target=${@: -1}; printf \'mv:%s\\n\' "$target" >> "$DEPLOY_TEST_DIR/events"; /usr/bin/mv "$@"; if [[ $DEPLOY_TEST_FAILURE == crash-after-release && $target == "$DEPLOY_TEST_DIR/root/current" ]] || [[ $DEPLOY_TEST_FAILURE == crash-after-config && $target == "$DEPLOY_TEST_DETECTION_PATH" ]]; then kill -KILL "$PPID"; fi; if [[ ! -e $DEPLOY_TEST_DIR/fault-fired ]] && { [[ $DEPLOY_TEST_FAILURE == after-release-mv && $target == "$DEPLOY_TEST_DIR/root/current" ]] || [[ $DEPLOY_TEST_FAILURE == after-config-mv && $target == "$DEPLOY_TEST_DETECTION_PATH" ]]; }; then touch "$DEPLOY_TEST_DIR/fault-fired"; exit 42; fi; if [[ $DEPLOY_TEST_FAILURE == channel && $target == "$DEPLOY_TEST_DIR/etc/channel" ]]; then exit 43; fi',
    ln: 'target=${@: -1}; printf \'ln:%s\\n\' "$target" >> "$DEPLOY_TEST_DIR/events"; if [[ $DEPLOY_TEST_FAILURE == backup-fail && $target == "$DEPLOY_TEST_BACKUP_PATH" ]]; then exit 45; fi; exec /usr/bin/ln "$@"',
    install: 'if [[ $DEPLOY_TEST_FAILURE == management ]]; then exit 44; fi; exec /usr/bin/install "$@"',
    systemctl: 'if [[ $1 == stop && $DEPLOY_TEST_FAILURE == config-changed && ! -e $DEPLOY_TEST_DIR/config-edit-done ]]; then printf \'\\n\' >> "$DEPLOY_TEST_DETECTION_PATH"; touch "$DEPLOY_TEST_DIR/config-edit-done"; fi\nif [[ $1 == start ]]; then revision=$(cat "$DEPLOY_TEST_DIR/root/current/REVISION"); if [[ $revision == old ]] && grep -q \'"version": 2\' "$DEPLOY_TEST_DETECTION_PATH"; then echo incompatible-old-config >> "$DEPLOY_TEST_DIR/events"; exit 42; fi; if [[ $revision == candidate ]]; then (cd "$DEPLOY_TEST_DIR/root/current" && "$DEPLOY_TEST_DIR/root/node/bin/node" --env-file="$DEPLOY_TEST_DIR/etc/christmasdust.env" --input-type=module -e \'import {readConfig} from "./src/config/index.js"; import {RatingsStore} from "./src/storage/ratings.js"; import {PlayerStatsStore} from "./src/storage/player-stats.js"; const config=readConfig(); new PlayerStatsStore(config.statsPath).close(); console.log("stats-path:"+config.statsPath); const path=config.ratingsPath; new RatingsStore(path).close(); console.log("ratings-path:"+path);\') >> "$DEPLOY_TEST_DIR/events"; echo changed > "$DEPLOY_TEST_DIR/lib/snapshot.json"; fi; fi\nexit 0',
    curl: 'revision=$(cat "$DEPLOY_TEST_DIR/root/current/REVISION"); if [[ $DEPLOY_TEST_FAILURE == health && $revision == candidate ]]; then exit 22; fi; if [[ $DEPLOY_TEST_FAILURE == revision && $revision == candidate ]]; then revision=wrong; fi; printf \'{"ready":true,"revision":"%s"}\\n\' "$revision"'
  };
  if (options.retention) {
    mocks.git = mocks.git.replace('echo candidate', 'echo ' + candidateRevision);
    mocks.systemctl = mocks.systemctl.replace('== candidate', '== ' + candidateRevision);
    mocks.curl = mocks.curl.replaceAll('== candidate', '== ' + candidateRevision);
    mocks.date = 'echo 20240101T000000';
    mocks.rm = `if [[ $DEPLOY_TEST_FAILURE == prune && ${'${@: -1}'} == "$DEPLOY_TEST_DIR/root/releases/${releases[1]}" ]]; then exit 13; fi
exec /usr/bin/rm "$@"`;
  }
  if (['restore-fsync', 'rollback-health'].includes(failure)) {
    mocks.curl = 'if [[ $DEPLOY_TEST_FAILURE == rollback-health ]]; then exit 22; fi\n' +
      mocks.curl.replace('== health', '== restore-fsync');
  }
  if (['TERM', 'INT'].includes(failure)) {
    mocks.systemctl = mocks.systemctl.replace('exit 0', `if [[ $1 == start && $revision == candidate ]]; then kill -${failure} "$PPID"; fi\nexit 0`);
  }
  for (const [name, body] of Object.entries(mocks)) await writeFile(join(dir, 'bin', name), `#!/bin/bash\nset -eu\n${body}\n`, { mode: 0o755 });
  let script = await readFile(new URL('../scripts/christmasdust', import.meta.url), 'utf8');
  script = script.replaceAll('/opt/christmasdust', join(dir, 'root')).replaceAll('/etc/christmasdust', join(dir, 'etc'))
    .replaceAll('/var/lib/christmasdust', join(dir, 'lib')).replaceAll('/run/lock/christmasdust-update.lock', join(dir, 'lock'))
    .replaceAll('/usr/local/bin', join(dir, 'bin')).replace('[[ $EUID == 0 ]]', 'true')
    .replace('/usr/sbin:/usr/bin:/sbin:/bin', `${join(dir, 'bin')}:/usr/sbin:/usr/bin:/sbin:/bin`);
  const scriptPath = join(dir, 'updater'); await writeFile(scriptPath, script);
  const run = () => spawnSync('bash', [scriptPath, 'update'], { env: { ...process.env, DEPLOY_TEST_DIR: dir,
    DEPLOY_TEST_DETECTION_PATH: detectionPath, DEPLOY_TEST_BACKUP_PATH: backupPath, DEPLOY_TEST_FAILURE: failure }, encoding: 'utf8', timeout: 15000 });
  const firstResult = run();
  const result = options.repeatUpdate && firstResult.status === 0 ? run() : firstResult;
  const snapshot = await readFile(join(dir, 'lib/snapshot.json'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const events = await readFile(join(dir, 'events'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const backup = await readFile(backupPath, 'utf8').catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  const defaultDetection = await readFile(defaultPath, 'utf8').catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  const environment = await readFile(join(dir, 'etc/christmasdust.env'), 'utf8');
  const environmentStat = await stat(join(dir, 'etc/christmasdust.env'));
  const ratingsFile = await stat(ratingsPath).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  const statsFile = await stat(statsPath);
  const persistedStats = new PlayerStatsStore(statsPath);
  const samples = persistedStats.db.prepare('SELECT players FROM player_samples').all().map(row => row.players);
  persistedStats.close();
  return { dir, releaseDir, statsPath, statsFile, samples, environment, environmentStat, originalEnv, ratingsPath, ratingsFile, result, firstResult, current: await readlink(join(dir, 'root/current')), snapshot, old,
    detection: await readFile(detectionPath, 'utf8'), detectionMode: (await stat(detectionPath)).mode & 0o777,
    detectionPath, defaultDetection, backup, backupPath, backupMode: backup === null ? null : (await stat(backupPath)).mode & 0o777,
    backupOwner: backup === null ? null : (await stat(backupPath)).uid,
    backupDirMode: backup === null ? null : (await stat(dirname(backupPath))).mode & 0o777, events };
}
for (const failure of ['restore-fsync', 'rollback-health']) test(`failed ${failure} preserves both transaction backups and reports paths`, async t => {
  const state = await transaction(t, failure);
  assert.notEqual(state.result.status, 0);
  for (const [file, contents] of [['detection.json', legacyBytes], ['snapshot.json', 'previous-snapshot']]) {
    const path = state.result.stderr.split('\n').find(line => line.endsWith('/' + file))?.split(' ').at(-1);
    assert.ok(path?.startsWith(dirname(dirname(state.detectionPath)) + '/'), state.result.stderr);
    assert.equal(await readFile(path, 'utf8'), contents);
    assert.equal((await stat(dirname(path))).mode & 0o777, 0o700);
  }
  assert.equal(state.backup, legacyBytes);
});
for (const [signal, status] of [['TERM', 143], ['INT', 130]]) test(`${signal} after startup rolls back and exits ${status}`, async t => {
  const state = await transaction(t, signal);
  assert.equal(state.result.status, status);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, legacyBytes);
  assert.equal(state.snapshot, 'previous-snapshot');
});
for (const failure of ['low-space', 'bad-df', 'failed-df']) test(`disk preflight rejects ${failure} before creating any files`, async t => {
  const state = await transaction(t, failure);
  assert.notEqual(state.result.status, 0);
  assert.match(state.result.stderr, /free space/i);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, legacyBytes);
  assert.equal(state.snapshot, 'previous-snapshot');
  assert.equal(state.environment, state.originalEnv);
  assert.equal(state.events, '');
  assert.deepEqual((await readdir(state.dir)).sort(), ['bin', 'etc', 'fixture', 'lib', 'root', 'updater']);
  assert.deepEqual(await readdir(state.releaseDir), ['previous']);
  assert.deepEqual((await readdir(join(state.dir, 'etc'))).sort(), ['channel', 'christmasdust.env', 'detection.json']);
});
test('a failed post-update disk measurement warns without invalidating the deployment', async t => {
  const state = await transaction(t, 'post-df');
  assert.equal(state.result.status, 0);
  assert.notEqual(state.current, state.old);
  assert.match(state.result.stderr, /free space/i);
});
test('release retention protects current and previous despite misleading names and mtimes', async t => {
  const state = await transaction(t, '', true, legacyBytes, { retention: true });
  assert.equal(state.result.status, 0, state.result.stderr);
  assert.deepEqual((await readdir(state.releaseDir)).sort(),
    [basename(state.current), releases[0], releases[3], linked, ...foreign].sort());
  assert.equal(await readlink(join(state.releaseDir, linked)), join(state.releaseDir, '../node'));
  assert.equal(await readFile(join(state.releaseDir, '../node/keep'), 'utf8'), 'protected');
  for (const name of releases.slice(1, 3)) assert.ok(state.result.stdout.includes(name));
});
for (const failure of ['health', 'management', 'channel']) test(`no release pruning after ${failure} failure`, async t => {
  const state = await transaction(t, failure, true, legacyBytes, { retention: true });
  assert.notEqual(state.result.status, 0);
  const remaining = await readdir(state.releaseDir);
  assert.ok(releases.every(name => remaining.includes(name)));
});
test('a pruning error warns and leaves the healthy release committed', async t => {
  const state = await transaction(t, 'prune', true, legacyBytes, { retention: true });
  assert.equal(state.result.status, 0);
  assert.notEqual(state.current, state.old);
  assert.ok(state.result.stderr.includes(releases[1]));
  const remaining = await readdir(state.releaseDir);
  assert.ok(remaining.includes(releases[1]));
  assert.ok(!remaining.includes(releases[2]));
});
test('repeating the same revision creates another protected release and still prunes', async t => {
  const state = await transaction(t, '', true, legacyBytes, { retention: true, repeatUpdate: true });
  assert.equal(state.result.status, 0, state.result.stderr);
  const remaining = (await readdir(state.releaseDir)).filter(name => !foreign.includes(name) && name !== linked);
  assert.equal(remaining.length, 3);
  assert.equal(remaining.filter(name => name.includes(candidateRevision.slice(0, 12))).length, 2);
  assert.ok(remaining.includes(releases[3]));
});
test('updater commits a prepared, healthy candidate', async t => {
  const { result, current, snapshot, old, detection, detectionMode } = await transaction(t);
  assert.match(result.stdout, /Free space after update: 40960 KiB/);
  assert.match(result.stderr, /less than 100 MiB/i);
  assert.equal(result.status, 0, result.stdout + result.stderr); assert.notEqual(current, old); assert.equal(snapshot.trim(), 'changed');
  const migrated = JSON.parse(detection);
  assert.equal(migrated.version, 2); assert.ok(migrated.strong.includes('weihnachten'));
  assert.ok(migrated.related.includes('santa')); assert.deepEqual(migrated.include, legacy.include);
  assert.deepEqual(migrated.exclude, legacy.exclude); assert.equal(detectionMode, 0o640);
});
test('updater can retry after a crash left an unused next-link', async t => {
  const { result, current, old, detection } = await transaction(t, 'stale-link');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.notEqual(current, old); assert.equal(JSON.parse(detection).version, 2);
});
test('updater preparation failure leaves running release and data untouched', async t => {
  const { result, current, snapshot, old, detection } = await transaction(t, 'prepare');
  assert.notEqual(result.status, 0); assert.equal(current, old); assert.equal(snapshot, 'previous-snapshot');
  assert.equal(detection, legacyBytes);
});
test('updater health failure automatically restores prior release and snapshot', async t => {
  const { result, current, snapshot, old, detection, detectionMode, events } = await transaction(t, 'health');
  assert.notEqual(result.status, 0, result.stdout + result.stderr); assert.equal(current, old); assert.equal(snapshot, 'previous-snapshot');
  assert.equal(detection, legacyBytes); assert.equal(detectionMode, 0o640); assert.doesNotMatch(events, /incompatible-old-config/);
  assert.match(result.stderr, /Previous version is healthy/);
  const lines = events.split('\n');
  const snapshotRestore = lines.findLastIndex(line => line.startsWith('mv:') && line.endsWith('/lib/snapshot.json'));
  const oldPointer = lines.findLastIndex(line => line.startsWith('mv:') && line.endsWith('/root/current'));
  const snapshotBarrier = lines.findIndex((line, index) => index > snapshotRestore && line.startsWith('fsync:') && line.endsWith('/lib'));
  assert.ok(snapshotRestore >= 0 && snapshotRestore < snapshotBarrier && snapshotBarrier < oldPointer, events);
});
test('updater health failure removes candidate snapshot when previous release had none', async t => {
  const { result, current, snapshot, old, detection } = await transaction(t, 'health', false);
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.equal(current, old);
  assert.equal(snapshot, null);
  assert.equal(detection, legacyBytes);
  assert.match(result.stderr, /Previous version is healthy/);
});
test('staged validation failure leaves exact legacy bytes and old release active', async t => {
  const { result, current, snapshot, old, detection } = await transaction(t, 'validation');
  assert.notEqual(result.status, 0);
  assert.equal(current, old); assert.equal(snapshot, 'previous-snapshot');
  assert.equal(detection, legacyBytes);
});
test('invalid legacy configuration fails before any live change', async t => {
  const invalid = '{"strong":["xmas"],"weak":[],"include":["127.0.0.1:1"],"exclude":[]}\n';
  const { result, current, snapshot, old, detection } = await transaction(t, '', true, invalid);
  assert.notEqual(result.status, 0);
  assert.equal(current, old); assert.equal(snapshot, 'previous-snapshot');
  assert.equal(detection, invalid);
});
test('unsupported future detection version blocks update without changing live bytes', async t => {
  const future = '{"version": 99, "strong": [], "related": [], "weak": [], "include": [], "exclude": []}\n';
  const { result, current, old, detection } = await transaction(t, '', true, future);
  assert.notEqual(result.status, 0); assert.equal(current, old); assert.equal(detection, future);
});
test('operator edit during update is retained instead of overwritten', async t => {
  const { result, current, old, detection } = await transaction(t, 'config-changed');
  assert.notEqual(result.status, 0);
  assert.equal(current, old); assert.equal(detection, `${legacyBytes}\n`);
});
test('revision mismatch restores old release and exact detection bytes before restart', async t => {
  const { result, current, snapshot, old, detection, detectionMode, events } = await transaction(t, 'revision');
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.equal(current, old); assert.equal(snapshot, 'previous-snapshot');
  assert.equal(detection, legacyBytes); assert.equal(detectionMode, 0o640); assert.doesNotMatch(events, /incompatible-old-config/);
  assert.match(result.stderr, /Previous version is healthy/);
});
test('current detection config is not rewritten during a successful update', async t => {
  const currentBytes = await readFile(new URL('../config/detection.json', import.meta.url), 'utf8');
  const { result, detection, current, old, backup } = await transaction(t, '', true, currentBytes);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.notEqual(current, old); assert.equal(detection, currentBytes);
  assert.equal(backup, null);
});
test('successful update keeps custom detection terms while moving legacy defaults', async t => {
  const custom = `${JSON.stringify({ ...legacy, strong: [...legacy.strong, 'mychristmasserver'],
    weak: [...legacy.weak, 'mywinterterm'] }, null, 2)}\n`;
  const { result, detection } = await transaction(t, '', true, custom);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const migrated = JSON.parse(detection);
  assert.ok(migrated.strong.includes('mychristmasserver'));
  assert.ok(migrated.weak.includes('mywinterterm'));
  assert.deepEqual(migrated.include, legacy.include); assert.deepEqual(migrated.exclude, legacy.exclude);
});
test('release pointer is durably committed before detection config replacement', async t => {
  const { result, events } = await transaction(t);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const lines = events.split('\n');
  const root = lines.find(line => line.startsWith('mv:') && line.endsWith('/root/current'));
  const config = lines.find(line => line.startsWith('mv:') && line.endsWith('/etc/detection.json'));
  const releaseIndex = lines.indexOf(root);
  const treeSyncIndex = lines.findIndex(line => line.startsWith('sync:-f ') && line.includes('/root/releases/'));
  const rootFsyncIndex = lines.findIndex((line, index) => index > releaseIndex && line === root.replace('mv:', 'fsync:').replace('/current', ''));
  const configIndex = lines.indexOf(config);
  const configFsyncIndex = lines.findIndex((line, index) => index > configIndex && line === config.replace('mv:', 'fsync:').replace('/detection.json', ''));
  assert.ok(treeSyncIndex >= 0 && treeSyncIndex < releaseIndex && releaseIndex < rootFsyncIndex && rootFsyncIndex < configIndex && configIndex < configFsyncIndex, events);
});
test('abrupt updater death at each switch boundary leaves compatible release and config', async t => {
  for (const [failure, expectedVersion] of [['crash-after-release', undefined], ['crash-after-config', 2]]) {
    const state = await transaction(t, failure);
    assert.equal(state.result.signal, 'SIGKILL');
    assert.notEqual(state.current, state.old);
    assert.equal(JSON.parse(state.detection).version, expectedVersion);
  }
});
test('failure after release pointer replacement restores compatible old state', async t => {
  const { result, current, old, detection, events } = await transaction(t, 'after-release-mv');
  assert.notEqual(result.status, 0); assert.equal(current, old); assert.equal(detection, legacyBytes);
  assert.doesNotMatch(events, /incompatible-old-config/);
});
test('failure after config replacement restores config before old release', async t => {
  const { result, current, old, detection, events } = await transaction(t, 'after-config-mv');
  assert.notEqual(result.status, 0); assert.equal(current, old); assert.equal(detection, legacyBytes);
  assert.doesNotMatch(events, /incompatible-old-config/);
  const lines = events.split('\n');
  const replacements = lines.filter(line => line.endsWith('/etc/detection.json'));
  assert.equal(replacements.length, 2);
  const restoredConfigIndex = lines.findLastIndex(line => line.startsWith('mv:') && line.endsWith('/etc/detection.json'));
  const restoredReleaseIndex = lines.findLastIndex(line => line.startsWith('mv:') && line.endsWith('/root/current'));
  const configBarrier = lines.findIndex((line, index) => index > restoredConfigIndex && line.startsWith('fsync:') && line.endsWith('/etc'));
  assert.ok(restoredConfigIndex < configBarrier && configBarrier < restoredReleaseIndex, events);
});
for (const failure of ['management', 'channel']) test(`post-health ${failure} failure keeps healthy release and migrated config`, async t => {
  const { result, current, old, detection, events } = await transaction(t, failure);
  assert.notEqual(result.status, 0); assert.notEqual(current, old);
  assert.equal(JSON.parse(detection).version, 2);
  assert.doesNotMatch(events, /incompatible-old-config/);
  assert.match(result.stderr, /Application is healthy/);
});
test('first legacy migration retains exact durable v1 backup before v2 commit', async t => {
  const state = await transaction(t);
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.backup, legacyBytes);
  assert.equal(state.backupMode, 0o640);
  assert.equal(state.backupOwner, process.getuid());
  assert.equal(state.backupDirMode, 0o700);
  const lines = state.events.split('\n');
  const linked = lines.indexOf(`ln:${state.backupPath}`);
  const durable = lines.findIndex((line, index) => index > linked && line === `fsync:${dirname(state.backupPath)}`);
  const liveCommit = lines.indexOf(`mv:${state.detectionPath}`);
  assert.ok(linked >= 0 && linked < durable && durable < liveCommit, state.events);
});
test('custom absolute detection path works with the default file absent', async t => {
  const state = await transaction(t, '', true, legacyBytes, { customPath: true });
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.defaultDetection, null);
  assert.equal(JSON.parse(state.detection).version, 2);
  assert.equal(state.backup, legacyBytes);
  assert.ok(state.events.includes(`mv:${state.detectionPath}`));
});
test('custom path update never touches an unused default detection file', async t => {
  const state = await transaction(t, '', true, legacyBytes, { customPath: true, defaultBytes: 'unused-default\n' });
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.defaultDetection, 'unused-default\n');
  assert.equal(JSON.parse(state.detection).version, 2);
});
test('custom path health failure restores its original bytes and removes new rollback backup', async t => {
  const state = await transaction(t, 'health', true, legacyBytes, { customPath: true });
  assert.notEqual(state.result.status, 0);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, legacyBytes);
  assert.equal(state.defaultDetection, null);
  assert.equal(state.backup, null);
});
test('second update leaves the first v1 backup byte-identical', async t => {
  const state = await transaction(t, '', true, legacyBytes, { repeatUpdate: true });
  assert.equal(state.firstResult.status, 0, state.firstResult.stdout + state.firstResult.stderr);
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.backup, legacyBytes);
  assert.equal(JSON.parse(state.detection).version, 2);
});
test('backup creation failure aborts before v2 config commit', async t => {
  const state = await transaction(t, 'backup-fail');
  assert.notEqual(state.result.status, 0);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, legacyBytes);
  assert.equal(state.backup, null);
});
test('failure after backup creation removes uncommitted rollback metadata', async t => {
  const state = await transaction(t, 'after-backup');
  assert.notEqual(state.result.status, 0);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, legacyBytes);
  assert.equal(state.backup, null);
});
test('existing invalid rollback backup blocks migration without replacing it', async t => {
  const invalid = '{"version":2,"strong":[],"related":[],"weak":[],"include":[],"exclude":[]}\n';
  const state = await transaction(t, '', true, legacyBytes, { initialBackupBytes: invalid });
  assert.notEqual(state.result.status, 0);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, legacyBytes);
  assert.equal(state.backup, invalid);
});
test('existing invalid rollback backup also blocks a v2-to-v2 update', async t => {
  const currentBytes = await readFile(new URL('../config/detection.json', import.meta.url), 'utf8');
  const invalid = '{"version":99}\n';
  const state = await transaction(t, '', true, currentBytes, { initialBackupBytes: invalid });
  assert.notEqual(state.result.status, 0);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, currentBytes);
  assert.equal(state.backup, invalid);
});
test('existing valid v1 backup is never overwritten by another migration', async t => {
  const prior = `${JSON.stringify({ ...legacy, strong: ['olderchristmas'] })}\n`;
  const state = await transaction(t, '', true, legacyBytes, { initialBackupBytes: prior });
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.backup, prior);
  assert.equal(JSON.parse(state.detection).version, 2);
});
test('failed update preserves a valid pre-existing v1 backup', async t => {
  const state = await transaction(t, 'health', true, legacyBytes, { initialBackupBytes: legacyBytes });
  assert.notEqual(state.result.status, 0);
  assert.equal(state.current, state.old);
  assert.equal(state.detection, legacyBytes);
  assert.equal(state.backup, legacyBytes);
});
test('native update rejects relative or missing configured detection paths', async t => {
  for (const configuredPath of ['./detection.json', '/missing/christmasdust/detection.json']) {
    const state = await transaction(t, '', true, legacyBytes, { configuredPath });
    assert.notEqual(state.result.status, 0);
    assert.equal(state.current, state.old);
    assert.equal(state.detection, legacyBytes);
  }
});
test('retained pre-v2 loader accepts the preserved backup after manual restoration', async t => {
  const state = await transaction(t);
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  const oldLoader = bytes => {
    const parsed = JSON.parse(bytes);
    for (const key of Object.keys(parsed)) if (!['strong', 'weak', 'include', 'exclude'].includes(key)) throw new Error('Unknown legacy key');
    return parsed;
  };
  assert.throws(() => oldLoader(state.detection), /Unknown legacy key/);
  assert.deepEqual(oldLoader(state.backup), legacy);
  const restore = join(dirname(state.detectionPath), '.manual-restore');
  await writeFile(restore, state.backup);
  await rename(restore, state.detectionPath);
  assert.deepEqual(oldLoader(await readFile(state.detectionPath, 'utf8')), legacy);
});

test('legacy native env gains persistent ratings path before candidate starts with an old unit', async t => {
  const state = await transaction(t, '', true, legacyBytes, { repeatUpdate: true });
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.environment, `${state.originalEnv}\nRATINGS_PATH=${state.ratingsPath}\nSTATS_PATH=${state.statsPath}\n`);
  assert.equal(state.environment.match(/^RATINGS_PATH=/gm).length, 1);
  assert.equal(state.environmentStat.mode & 0o777, 0o640);
  assert.equal(state.environmentStat.uid, process.getuid());
  assert.equal(state.environmentStat.gid, process.getgid());
  assert.ok(state.ratingsFile?.isFile());
  assert.equal(state.ratingsFile.mode & 0o777, 0o600);
  assert.ok(state.events.includes(`ratings-path:${state.ratingsPath}`));
});

test('native upgrade preserves operator-defined ratings and stats paths and exact env bytes', async t => {
  const state = await transaction(t, '', true, legacyBytes, { customRatingsPath: true, customStatsPath: true });
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.environment, state.originalEnv);
  assert.ok(state.ratingsFile?.isFile());
  assert.ok(state.events.includes(`ratings-path:${state.ratingsPath}`));
});

test('failed upgrade retains additive ratings env setting and database across rollback', async t => {
  const state = await transaction(t, 'health');
  assert.notEqual(state.result.status, 0);
  assert.equal(state.current, state.old);
  assert.equal(state.environment, `${state.originalEnv}\nRATINGS_PATH=${state.ratingsPath}\nSTATS_PATH=${state.statsPath}\n`);
  assert.ok(state.ratingsFile?.isFile());
  assert.match(state.result.stderr, /Previous version is healthy/);
});


test('legacy update and repeat update keep history outside releases with restricted permissions', async t => {
  const state = await transaction(t, '', true, legacyBytes, { repeatUpdate: true });
  assert.equal(state.result.status, 0, state.result.stdout + state.result.stderr);
  assert.equal(state.environment.match(/^STATS_PATH=/gm).length, 1);
  assert.ok(state.events.includes(`stats-path:${state.statsPath}`));
  assert.equal(state.statsFile.mode & 0o777, 0o600);
  assert.deepEqual(state.samples, [17]);
  assert.equal(state.environmentStat.mode & 0o777, 0o640);
  const unit = await readFile(new URL('../deploy/christmasdust.service', import.meta.url), 'utf8');
  const installer = await readFile(new URL('../install.sh', import.meta.url), 'utf8');
  assert.match(unit, /Environment=STATS_PATH=\/var\/lib\/christmasdust\/player-stats.sqlite/);
  assert.match(unit, /ReadWritePaths=\/var\/lib\/christmasdust/);
  assert.match(installer, /STATS_PATH=\/var\/lib\/christmasdust\/player-stats.sqlite/);
});

test('history and its additive native setting survive failed update rollback', async t => {
  const state = await transaction(t, 'health');
  assert.notEqual(state.result.status, 0); assert.equal(state.current, state.old);
  assert.ok(state.environment.includes(`STATS_PATH=${state.statsPath}\n`));
  assert.deepEqual(state.samples, [17]); assert.equal(state.statsFile.mode & 0o777, 0o600);
});
