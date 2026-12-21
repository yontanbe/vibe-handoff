import fs from 'node:fs';

// Never write through a symlink: a folder you were handed could point one of
// the kit files at any path on your machine.
export function safeWrite(file, content) {
  let st = null;
  try { st = fs.lstatSync(file); } catch { /* does not exist yet */ }
  if (st && st.isSymbolicLink()) {
    throw new Error(`${file} is a symbolic link. Refusing to write through it. Remove the link and run again.`);
  }
  if (st && !st.isFile()) throw new Error(`${file} exists and is not a regular file.`);
  fs.writeFileSync(file, content);
}

export const INVOKE = 'npx -y github:yontanbe/vibe-handoff';

export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
