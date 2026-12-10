#!/usr/bin/env node
// Garde-fou (BAR-123, audit BAR-5) : toute variable préfixée VITE_ lue par le
// front est injectée dans le bundle et devient publique. Un secret (secret
// client OAuth, clé service-role…) ne doit donc jamais porter ce préfixe : il
// va dans les secrets des fonctions edge Supabase (`supabase secrets set`).
//
// Le script échoue si un nom VITE_ contenant SECRET ou SERVICE_ROLE apparaît
// dans le code du front ou dans le modèle d'environnement. Il tourne avec
// `npm run lint`, donc dans la CI.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const TARGETS = ["src", "index.html", "vite.config.ts", ".env.example"];
const FORBIDDEN = /VITE_[A-Za-z0-9_]*(SECRET|SERVICE_ROLE)[A-Za-z0-9_]*/g;

function* walk(path) {
  if (!existsSync(path)) return;
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path)) {
      if (entry === "node_modules" || entry === "dist") continue;
      yield* walk(join(path, entry));
    }
  } else {
    yield path;
  }
}

const hits = [];
for (const target of TARGETS) {
  for (const file of walk(join(ROOT, target))) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const match of line.matchAll(FORBIDDEN)) {
        hits.push(`${relative(ROOT, file)}:${i + 1}  ${match[0]}`);
      }
    });
  }
}

if (hits.length > 0) {
  console.error("Variables publiques interdites (préfixe VITE_ + secret) :");
  for (const hit of hits) console.error(`  ${hit}`);
  console.error(
    "\nUne variable VITE_ est envoyée au navigateur. Placez ce secret dans les " +
      "secrets des fonctions edge Supabase, sans préfixe VITE_.",
  );
  process.exit(1);
}
console.log("check-public-env : aucune variable VITE_ secrète.");
