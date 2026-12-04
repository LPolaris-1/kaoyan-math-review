import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('../scripts/run-professional-sync.ps1', import.meta.url));
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const isWindows = process.platform === 'win32';
const windowsPsModules = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');

test('launcher uses encrypted per-user credential and does not put it in child arguments', async () => {
  const source = await readFile(launcher, 'utf8');
  assert.match(source, /ConvertTo-SecureString/);
  assert.match(source, /SecureStringToBSTR/);
  assert.match(source, /ZeroFreeBSTR/);
  assert.match(source, /EnvironmentVariables\.Remove\('PROFESSIONAL_SYNC_TOKEN'\)/);
  assert.match(source, /CreateNoWindow\s*=\s*\$true/);
  const argumentsLine = source.split(/\r?\n/).find((line) => /\$info\.Arguments\s*=/.test(line));
  assert.ok(argumentsLine);
  assert.doesNotMatch(argumentsLine, /token|credential/i);
  assert.match(argumentsLine, /--watch/);
});

test('Windows DPAPI credential is passed to child without output and its exit status is preserved', { skip: !isWindows }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'professional-launcher-'));
  const credential = path.join(root, 'synthetic-credential.txt');
  const fakeScript = path.join(root, 'fake sync.mjs');
  const token = 'synthetic-test-token-20261204';
  const makeCredential = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    '$s=ConvertTo-SecureString $env:TEST_FAKE_TOKEN -AsPlainText -Force; [IO.File]::WriteAllText($env:TEST_FAKE_CREDENTIAL,(ConvertFrom-SecureString $s))'],
  { encoding: 'utf8', env: { ...process.env, PSModulePath: windowsPsModules, TEST_FAKE_TOKEN: token, TEST_FAKE_CREDENTIAL: credential } });
  assert.equal(makeCredential.status, 0, makeCredential.stderr);
  assert.notEqual((await readFile(credential, 'utf8')).trim(), token);
  await writeFile(fakeScript, `const ok = process.argv.includes('--watch') && process.env.PROFESSIONAL_SYNC_TOKEN === process.env.TEST_FAKE_TOKEN && process.env.PROFESSIONAL_SYNC_ROOT === process.env.TEST_FAKE_ROOT && process.env.PROFESSIONAL_SYNC_URL === 'http://127.0.0.1:3100/'; process.exit(ok ? 17 : 19);`, 'utf8');
  const run = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', launcher,
    '-NodePath', process.execPath, '-ScriptPath', fakeScript, '-Url', 'http://127.0.0.1:3100',
    '-VaultRoot', root, '-CredentialPath', credential],
  { encoding: 'utf8', timeout: 15000, env: { ...process.env, PSModulePath: windowsPsModules, TEST_FAKE_TOKEN: token, TEST_FAKE_ROOT: root } });
  assert.equal(run.status, 17, run.stderr);
  assert.doesNotMatch((run.stdout || '') + (run.stderr || ''), /synthetic-test-token/);
});

test('invalid credentials fail without printing credential material', { skip: !isWindows }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'professional-launcher-'));
  const credential = path.join(root, 'invalid.txt');
  await writeFile(credential, 'not-a-real-key', 'utf8');
  const run = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', launcher,
    '-NodePath', process.execPath, '-ScriptPath', launcher, '-Url', 'https://example.test',
    '-VaultRoot', root, '-CredentialPath', credential], { encoding: 'utf8', timeout: 15000, env: { ...process.env, PSModulePath: windowsPsModules } });
  assert.notEqual(run.status, 0);
  assert.doesNotMatch((run.stdout || '') + (run.stderr || ''), /not-a-real-key/);
});

test('missing vault directory is rejected without starting child', { skip: !isWindows }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'professional-launcher-'));
  const credential = path.join(root, 'invalid.txt');
  await writeFile(credential, 'not-a-real-key', 'utf8');
  const run = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', launcher,
    '-NodePath', process.execPath, '-ScriptPath', launcher, '-Url', 'https://example.test',
    '-VaultRoot', path.join(root, 'missing'), '-CredentialPath', credential],
  { encoding: 'utf8', timeout: 15000, env: { ...process.env, PSModulePath: windowsPsModules } });
  assert.equal(run.status, 1);
  assert.doesNotMatch((run.stdout || '') + (run.stderr || ''), /not-a-real-key/);
});
