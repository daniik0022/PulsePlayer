const fs = require('fs');
const path = require('path');

const ROOT_DIR = __dirname;
const ELECTRON_DIST = path.join(ROOT_DIR, 'node_modules', 'electron', 'dist');
const targetFolder = process.argv[2] || (fs.existsSync(path.join(ROOT_DIR, 'build', 'PulsePlayer', 'PulsePlayer.exe')) ? 'PulsePlayer_Standalone' : 'PulsePlayer');
const OUTPUT_DIR = path.join(ROOT_DIR, 'build', targetFolder);
const KEEP_LOCALES = new Set(['en-US.pak', 'ru.pak']);

console.log('[BUILD] Starting ASAR packaging for PulsePlayer Windows x64...');

if (!fs.existsSync(ELECTRON_DIST)) {
  console.log('[BUILD] Electron dist not found, attempting to trigger download...');
  try {
    const installScript = path.join(ROOT_DIR, 'node_modules', 'electron', 'install.js');
    if (fs.existsSync(installScript)) {
      require('child_process').execSync(`"${process.execPath}" "${installScript}"`, { stdio: 'inherit' });
    }
  } catch (err) {
    console.warn('[BUILD] Electron install script error:', err.message);
  }
}

if (!fs.existsSync(ELECTRON_DIST)) {
  console.error('[BUILD ERROR] Electron dist not found at:', ELECTRON_DIST);
  process.exit(1);
}

if (fs.existsSync(OUTPUT_DIR)) {
  console.log('[BUILD] Cleaning previous build...');
  try {
    fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
  } catch (e) {
    console.warn('[BUILD] Could not clean full output dir (app may be running), updating files in-place...');
  }
}
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function copyRecursiveFiltered(src, dest, isLocalesDir = false) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    const childIsLocales = path.basename(src).toLowerCase() === 'locales';
    for (const child of fs.readdirSync(src)) {
      if (childIsLocales && !KEEP_LOCALES.has(child)) continue;
      copyRecursiveFiltered(path.join(src, child), path.join(dest, child), childIsLocales);
    }
  } else {
    if (isLocalesDir && !KEEP_LOCALES.has(path.basename(src))) return;
    fs.copyFileSync(src, dest);
  }
}

console.log('[BUILD] Copying slim Electron runtime...');
for (const item of fs.readdirSync(ELECTRON_DIST)) {
  copyRecursiveFiltered(path.join(ELECTRON_DIST, item), path.join(OUTPUT_DIR, item), item.toLowerCase() === 'locales');
}

const oldExe = path.join(OUTPUT_DIR, 'electron.exe');
const newExe = path.join(OUTPUT_DIR, 'PulsePlayer.exe');
if (fs.existsSync(oldExe)) {
  fs.renameSync(oldExe, newExe);
  console.log('[BUILD] Renamed executable -> PulsePlayer.exe');
}

const defaultAsar = path.join(OUTPUT_DIR, 'resources', 'default_app.asar');
if (fs.existsSync(defaultAsar)) {
  fs.unlinkSync(defaultAsar);
}

// Resolve production-only dependencies recursively
function collectProdPackages(rootDir) {
  const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const nmRoot = path.join(rootDir, 'node_modules');
  const visited = new Set();
  const queue = Object.keys(pkgJson.dependencies || {});

  while (queue.length > 0) {
    const dep = queue.shift();
    if (!dep || visited.has(dep)) continue;
    const depDir = path.join(nmRoot, dep);
    const depPkgPath = path.join(depDir, 'package.json');
    if (!fs.existsSync(depPkgPath)) continue;
    visited.add(dep);
    try {
      const subPkg = JSON.parse(fs.readFileSync(depPkgPath, 'utf8'));
      for (const subDep of Object.keys(subPkg.dependencies || {})) {
        if (!visited.has(subDep)) queue.push(subDep);
      }
      for (const optDep of Object.keys(subPkg.optionalDependencies || {})) {
        if (!visited.has(optDep) && fs.existsSync(path.join(nmRoot, optDep))) {
          queue.push(optDep);
        }
      }
    } catch (e) {}
  }
  return Array.from(visited);
}

// Build ASAR archive directly without extra dependencies
function buildAsar(entries, asarOutPath) {
  const header = { files: {} };
  const chunks = [];
  let offset = 0;

  function insertFile(relParts, absPath) {
    let cur = header;
    for (let i = 0; i < relParts.length - 1; i++) {
      const dir = relParts[i];
      if (!cur.files[dir]) cur.files[dir] = { files: {} };
      cur = cur.files[dir];
    }
    const buf = fs.readFileSync(absPath);
    const fileName = relParts[relParts.length - 1];
    cur.files[fileName] = { size: buf.length, offset: String(offset) };
    chunks.push(buf);
    offset += buf.length;
  }

  for (const { relParts, absPath } of entries) {
    insertFile(relParts, absPath);
  }

  const jsonBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const alignedLen = (jsonBuf.length + 3) & ~3;
  const headerPadded = Buffer.alloc(alignedLen, 0);
  jsonBuf.copy(headerPadded);

  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(alignedLen + 8, 4);
  prefix.writeUInt32LE(alignedLen + 4, 8);
  prefix.writeUInt32LE(jsonBuf.length, 12);

  fs.mkdirSync(path.dirname(asarOutPath), { recursive: true });
  const fd = fs.openSync(asarOutPath, 'w');
  try {
    fs.writeSync(fd, prefix);
    fs.writeSync(fd, headerPadded);
    for (const chunk of chunks) {
      fs.writeSync(fd, chunk);
    }
  } finally {
    fs.closeSync(fd);
  }
}

const appEntries = [];
function collectDirEntries(absDir, relPrefixParts) {
  if (!fs.existsSync(absDir)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(absDir);
  } catch (e) {
    return;
  }
  for (const entry of entries) {
    const absPath = path.join(absDir, entry);
    try {
      const stat = fs.statSync(absPath);
      const nextParts = [...relPrefixParts, entry];
      if (stat.isDirectory()) {
        collectDirEntries(absPath, nextParts);
      } else {
        appEntries.push({ relParts: nextParts, absPath });
      }
    } catch (e) {}
  }
}

const rootAppFiles = ['package.json', 'main.js', 'preload.js', 'discordRpc.js', 'lastFm.js'];
for (const f of rootAppFiles) {
  const absPath = path.join(ROOT_DIR, f);
  if (fs.existsSync(absPath)) {
    appEntries.push({ relParts: [f], absPath });
  }
}
collectDirEntries(path.join(ROOT_DIR, 'main'), ['main']);
collectDirEntries(path.join(ROOT_DIR, 'src'), ['src']);

const prodMods = collectProdPackages(ROOT_DIR);
console.log(`[BUILD] Packing ${prodMods.length} production packages into app.asar...`);
for (const mod of prodMods) {
  const modDir = path.join(ROOT_DIR, 'node_modules', mod);
  if (!fs.existsSync(modDir)) continue;
  const parts = ['node_modules', ...mod.split('/')];
  collectDirEntries(modDir, parts);
}

const asarDest = path.join(OUTPUT_DIR, 'resources', 'app.asar');
buildAsar(appEntries, asarDest);

const legacyUnpackedApp = path.join(OUTPUT_DIR, 'resources', 'app');
if (fs.existsSync(legacyUnpackedApp)) {
  try { fs.rmSync(legacyUnpackedApp, { recursive: true, force: true }); } catch (e) {}
}

const batContent = `@echo off\r\nstart "" "%~dp0PulsePlayer.exe"\r\nexit\r\n`;
fs.writeFileSync(path.join(OUTPUT_DIR, 'Запустить PulsePlayer.bat'), batContent, 'utf8');

console.log('[BUILD SUCCESS]');
console.log('[OUTPUT DIRECTORY]:', OUTPUT_DIR);
console.log('[ASAR]:', asarDest, `(${(fs.statSync(asarDest).size / (1024 * 1024)).toFixed(2)} MB)`);
console.log('[EXECUTABLE]:', newExe);
