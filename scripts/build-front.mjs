/**
 * Build del frontend con una carpeta temporal PROPIA.
 *
 * ¿Por qué? `vite build` usa esbuild, que escribe archivos en %TEMP% y luego
 * los borra. En esta máquina Windows/a veces el antivirus (u otro proceso)
 * mantiene el archivo abierto y el build muere con:
 *   [vite:esbuild-transpile] remove C:\Users\...\Temp\esbuild-xxxx: Access is denied
 *
 * Acá se apunta TEMP/TMP a `.tmp-build` DENTRO del proyecto antes de lanzar
 * vite, así esbuild escribe y borra dentro del proyecto.
 *
 * Uso:  npm run build   (es este script)
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = dirname(dirname(fileURLToPath(import.meta.url)));
const tmp = join(raiz, '.tmp-build');
mkdirSync(tmp, { recursive: true });

// Forzar la carpeta temporal para este proceso y sus hijos.
process.env.TEMP = tmp;
process.env.TMP = tmp;

const vite = join(raiz, 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(vite)) {
  console.error('No se encontró node_modules/vite. Ejecutá: npm install');
  process.exit(1);
}

console.log(`Compilando con TEMP = ${tmp}`);
const r = spawnSync(process.execPath, [vite, 'build'], {
  cwd: raiz,
  stdio: 'inherit',
  env: process.env,
});

// Limpiar (si algo quedó bloqueado, no importa)
try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignorar */ }

process.exit(r.status === null ? 1 : r.status);
