// Dawnwater's hand-in program (Node 22, standard library only). The game itself is the
// static site under game/ — plain files a desktop browser plays offline, no library and no
// network request. This program copies game/ and screenshots/ from beside itself to /output
// and writes /output/dossier.json, the summary the judge reads, with the vendored make.fun
// library. It runs twice in the grader and must write the same bytes both times, which a
// straight copy plus a deterministic dossier does.
//
// Play it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps: only text_max_bytes shapes the dossier bytes; the rest refuse an entry
// the scorer would refuse (more than 4 screenshots or one over 256 KiB, more than 993 files
// in game/ or 48 MiB of game files, a path under game/ over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('dawnwater: game/ and screenshots/ copied, dossier.json written');
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // The grader keeps a run's output from you, so read refusals here, in a local run.
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}
