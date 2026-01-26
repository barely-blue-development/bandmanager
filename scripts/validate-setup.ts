#!/usr/bin/env npx tsx
/**
 * BandManager - Script de validation de configuration
 * Lance ce script avant de démarrer ralph loop pour vérifier que tout est configuré correctement.
 *
 * Usage: npx tsx scripts/validate-setup.ts
 */

import { readFileSync, existsSync } from "fs";
import { execSync } from "child_process";
import { resolve } from "path";

// ANSI colors
const colors = {
  reset: "\x1b[0m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
};

const icons = {
  check: "✓",
  cross: "✗",
  warning: "⚠",
  info: "ℹ",
  arrow: "→",
};

interface ValidationResult {
  name: string;
  status: "pass" | "fail" | "warning";
  message: string;
  details?: string[];
}

const results: ValidationResult[] = [];

function log(message: string): void {
  console.log(message);
}

function logSection(title: string): void {
  log("");
  log(`${colors.bold}${colors.cyan}━━━ ${title} ━━━${colors.reset}`);
  log("");
}

function logResult(result: ValidationResult): void {
  const icon =
    result.status === "pass"
      ? `${colors.green}${icons.check}`
      : result.status === "warning"
        ? `${colors.yellow}${icons.warning}`
        : `${colors.red}${icons.cross}`;

  log(`  ${icon} ${result.name}${colors.reset}`);
  log(`    ${colors.dim}${result.message}${colors.reset}`);

  if (result.details && result.details.length > 0) {
    for (const detail of result.details) {
      log(`      ${colors.dim}${icons.arrow} ${detail}${colors.reset}`);
    }
  }

  results.push(result);
}

function execCommand(command: string): string | null {
  try {
    return execSync(command, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  } catch {
    return null;
  }
}

function parseEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) {
    return {};
  }

  const content = readFileSync(filePath, "utf-8");
  const env: Record<string, string> = {};

  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#")) {
      const match = trimmed.match(/^([^=]+)=(.*)$/);
      if (match) {
        env[match[1]] = match[2];
      }
    }
  }

  return env;
}

function isPlaceholder(value: string): boolean {
  const placeholderPatterns = [
    /^your-/i,
    /^placeholder/i,
    /-here$/i,
    /YOUR.*URL$/,
    /^https:\/\/your-project/i,
    /^your.*client.*id$/i,
  ];

  return placeholderPatterns.some((pattern) => pattern.test(value));
}

// ============================================================================
// Validations
// ============================================================================

function validateNodeVersion(): void {
  const nodeVersion = execCommand("node --version");
  if (!nodeVersion) {
    logResult({
      name: "Node.js",
      status: "fail",
      message: "Node.js n'est pas installé",
    });
    return;
  }

  const version = nodeVersion.replace("v", "");
  const major = parseInt(version.split(".")[0], 10);

  if (major >= 20) {
    logResult({
      name: "Node.js",
      status: "pass",
      message: `Version ${nodeVersion} (requise: >= 20.0.0)`,
    });
  } else {
    logResult({
      name: "Node.js",
      status: "fail",
      message: `Version ${nodeVersion} trop ancienne (requise: >= 20.0.0)`,
    });
  }
}

function validateNpmVersion(): void {
  const npmVersion = execCommand("npm --version");
  if (!npmVersion) {
    logResult({
      name: "npm",
      status: "fail",
      message: "npm n'est pas installé",
    });
    return;
  }

  const major = parseInt(npmVersion.split(".")[0], 10);

  if (major >= 10) {
    logResult({
      name: "npm",
      status: "pass",
      message: `Version ${npmVersion} (requise: >= 10.0.0)`,
    });
  } else {
    logResult({
      name: "npm",
      status: "fail",
      message: `Version ${npmVersion} trop ancienne (requise: >= 10.0.0)`,
    });
  }
}

function validateEnvFile(): void {
  const envPath = resolve(process.cwd(), ".env");

  if (!existsSync(envPath)) {
    logResult({
      name: "Fichier .env",
      status: "fail",
      message: "Le fichier .env n'existe pas",
      details: ["Copie .env.example vers .env et configure les valeurs"],
    });
    return;
  }

  logResult({
    name: "Fichier .env",
    status: "pass",
    message: "Le fichier .env existe",
  });
}

function validateEnvironmentVariables(): void {
  const env = parseEnvFile(resolve(process.cwd(), ".env"));

  // Variables requises et leur validation
  const requiredVars: {
    name: string;
    description: string;
    validate?: (value: string) => boolean;
  }[] = [
    {
      name: "VITE_SUPABASE_URL",
      description: "URL du projet Supabase",
      validate: (v) => v.includes("supabase.co") && !isPlaceholder(v),
    },
    {
      name: "VITE_SUPABASE_ANON_KEY",
      description: "Clé anonyme Supabase",
      validate: (v) => v.startsWith("eyJ") && v.length > 100,
    },
    {
      name: "VITE_GOOGLE_CLIENT_ID",
      description: "Client ID Google OAuth",
      validate: (v) => v.includes(".apps.googleusercontent.com") && !isPlaceholder(v),
    },
    {
      name: "VITE_GOOGLE_MAPS_API_KEY",
      description: "Clé API Google Maps",
      validate: (v) => v.startsWith("AIza") && !isPlaceholder(v),
    },
    {
      name: "VITE_SPOTIFY_CLIENT_ID",
      description: "Client ID Spotify (pour intégration musique)",
      validate: (v) => !isPlaceholder(v) && v.length > 10,
    },
    {
      name: "VITE_SPOTIFY_CLIENT_SECRET",
      description: "Client Secret Spotify",
      validate: (v) => !isPlaceholder(v) && v.length > 10,
    },
    {
      name: "VITE_SLACK_WEBHOOK_URL",
      description: "Webhook Slack (pour notifications)",
      validate: (v) => v.includes("hooks.slack.com") && !v.includes("YOUR/WEBHOOK"),
    },
    {
      name: "VITE_LANGUAGETOOL_API_URL",
      description: "URL API LanguageTool",
      validate: (v) => v.includes("languagetool"),
    },
    {
      name: "GCP_PROJECT_ID",
      description: "ID projet Google Cloud (pour déploiement)",
      validate: (v) => !isPlaceholder(v),
    },
  ];

  const optionalVars: {
    name: string;
    description: string;
    validate?: (value: string) => boolean;
  }[] = [];

  // Vérifier les variables requises
  logSection("Variables d'environnement requises");

  for (const variable of requiredVars) {
    const value = env[variable.name];

    if (!value) {
      logResult({
        name: variable.name,
        status: "fail",
        message: `Non définie - ${variable.description}`,
      });
    } else if (variable.validate && !variable.validate(value)) {
      logResult({
        name: variable.name,
        status: "fail",
        message: `Valeur placeholder ou invalide - ${variable.description}`,
        details: [`Valeur actuelle: ${value.substring(0, 30)}...`],
      });
    } else {
      logResult({
        name: variable.name,
        status: "pass",
        message: variable.description,
      });
    }
  }

  // Vérifier les variables optionnelles (si définies)
  if (optionalVars.length > 0) {
    logSection("Variables d'environnement optionnelles");

    for (const variable of optionalVars) {
      const value = env[variable.name];

      if (!value) {
        logResult({
          name: variable.name,
          status: "warning",
          message: `Non définie - ${variable.description}`,
        });
      } else if (variable.validate && !variable.validate(value)) {
        logResult({
          name: variable.name,
          status: "warning",
          message: `Valeur placeholder détectée - ${variable.description}`,
        });
      } else {
        logResult({
          name: variable.name,
          status: "pass",
          message: variable.description,
        });
      }
    }
  }
}

function validateMcpConfiguration(): void {
  // Claude Code utilise .mcp.json à la racine du projet
  const mcpPath = resolve(process.cwd(), ".mcp.json");

  if (!existsSync(mcpPath)) {
    logResult({
      name: "Configuration MCP",
      status: "fail",
      message: "Fichier .mcp.json non trouvé",
      details: ["Créez un fichier .mcp.json pour configurer les MCPs Claude Code"],
    });
    return;
  }

  try {
    const mcpContent = JSON.parse(readFileSync(mcpPath, "utf-8"));
    const servers = mcpContent.mcpServers || {};

    // Serveurs MCP attendus pour Claude Code
    const expectedServers = [
      { key: "github-mcp", name: "GitHub MCP", requiredEnv: ["GITHUB_PERSONAL_ACCESS_TOKEN"] },
      { key: "supabase-mcp", name: "Supabase MCP", requiredArgs: ["--project-ref", "--access-token"] },
      { key: "gcloud-mcp", name: "Google Cloud MCP", requiredArgs: [] },
    ];

    for (const server of expectedServers) {
      const serverConfig = servers[server.key];
      if (serverConfig) {
        const issues: string[] = [];

        // Vérifier les variables d'environnement requises
        if (server.requiredEnv) {
          for (const envVar of server.requiredEnv) {
            if (!serverConfig.env?.[envVar]) {
              issues.push(`Variable ${envVar} manquante`);
            }
          }
        }

        // Vérifier les arguments requis
        if (server.requiredArgs && serverConfig.args) {
          for (const arg of server.requiredArgs) {
            if (!serverConfig.args.includes(arg)) {
              issues.push(`Argument ${arg} manquant`);
            }
          }
        }

        if (issues.length > 0) {
          logResult({
            name: server.name,
            status: "warning",
            message: "Configuré mais incomplet",
            details: issues,
          });
        } else {
          logResult({
            name: server.name,
            status: "pass",
            message: "Configuré dans .mcp.json",
          });
        }
      } else {
        logResult({
          name: server.name,
          status: "fail",
          message: "Non configuré dans .mcp.json",
        });
      }
    }

    logResult({
      name: "MCP Config Format",
      status: "pass",
      message: "Format Claude Code (.mcp.json) valide",
    });
  } catch (e) {
    logResult({
      name: "Configuration MCP",
      status: "fail",
      message: "Erreur lors de la lecture de .mcp.json",
      details: [String(e)],
    });
  }
}

async function validateMcpConnectivity(): Promise<void> {
  const mcpPath = resolve(process.cwd(), ".mcp.json");

  if (!existsSync(mcpPath)) {
    return; // Already reported in validateMcpConfiguration
  }

  const mcpContent = JSON.parse(readFileSync(mcpPath, "utf-8"));
  const servers = mcpContent.mcpServers || {};

  // Vérifier les packages npm des MCPs
  const mcpPackages = [
    { server: "supabase-mcp", package: "@supabase/mcp-server-supabase", name: "Supabase MCP" },
    { server: "gcloud-mcp", package: "@google-cloud/gcloud-mcp", name: "Google Cloud MCP" },
    { server: "github-mcp", package: "@modelcontextprotocol/server-github", name: "GitHub MCP" },
  ];

  for (const mcp of mcpPackages) {
    if (servers[mcp.server]) {
      try {
        const result = execCommand(`npm view ${mcp.package} version 2>/dev/null`);
        if (result) {
          logResult({
            name: `${mcp.name} Package`,
            status: "pass",
            message: `Package ${mcp.package} disponible (v${result})`,
          });
        } else {
          logResult({
            name: `${mcp.name} Package`,
            status: "warning",
            message: `Package ${mcp.package} - vérification échouée`,
          });
        }
      } catch {
        logResult({
          name: `${mcp.name} Package`,
          status: "warning",
          message: `Impossible de vérifier ${mcp.package}`,
        });
      }
    }
  }

  // Test gcloud CLI availability
  const gcloudVersion = execCommand("gcloud --version 2>/dev/null | head -1");
  if (gcloudVersion) {
    logResult({
      name: "Google Cloud CLI",
      status: "pass",
      message: `gcloud CLI installé: ${gcloudVersion}`,
    });

    // Check if authenticated
    const gcloudAuth = execCommand("gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null");
    if (gcloudAuth) {
      logResult({
        name: "Google Cloud Auth",
        status: "pass",
        message: `Authentifié en tant que: ${gcloudAuth}`,
      });
    } else {
      logResult({
        name: "Google Cloud Auth",
        status: "warning",
        message: "Aucun compte Google Cloud authentifié",
        details: ["Lance 'gcloud auth login' pour t'authentifier"],
      });
    }

    // Check if project is set
    const gcloudProject = execCommand("gcloud config get-value project 2>/dev/null");
    if (gcloudProject && gcloudProject !== "(unset)") {
      logResult({
        name: "Google Cloud Project",
        status: "pass",
        message: `Projet actif: ${gcloudProject}`,
      });
    } else {
      logResult({
        name: "Google Cloud Project",
        status: "warning",
        message: "Aucun projet Google Cloud configuré",
        details: ["Lance 'gcloud config set project PROJECT_ID' pour configurer"],
      });
    }
  } else {
    logResult({
      name: "Google Cloud CLI",
      status: "warning",
      message: "gcloud CLI non installé ou non accessible",
      details: ["Le MCP Google Cloud peut nécessiter le CLI gcloud"],
    });
  }

  // Note sur la vérification via Claude Code
  log("");
  log(`  ${colors.cyan}${icons.info} Pour vérifier la connectivité MCP via Claude Code:${colors.reset}`);
  log(`    ${colors.dim}• Supabase: Demandez à Claude d'exécuter mcp__supabase-mcp__list_tables${colors.reset}`);
  log(`    ${colors.dim}• GitHub: Demandez à Claude d'exécuter mcp__github-mcp__search_repositories${colors.reset}`);
  log(`    ${colors.dim}• GCloud: Demandez à Claude d'exécuter mcp__gcloud-mcp__run_gcloud_command${colors.reset}`);
  log("");

  // Test LanguageTool API connectivity
  const env = parseEnvFile(resolve(process.cwd(), ".env"));
  const languageToolUrl = env.VITE_LANGUAGETOOL_API_URL;
  if (languageToolUrl) {
    try {
      const response = await fetch(`${languageToolUrl}/check`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "text=test&language=auto",
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        logResult({
          name: "LanguageTool API Connectivité",
          status: "pass",
          message: "API LanguageTool accessible et fonctionnelle",
        });
      } else {
        logResult({
          name: "LanguageTool API Connectivité",
          status: "warning",
          message: `Réponse inattendue: ${response.status}`,
        });
      }
    } catch (e) {
      logResult({
        name: "LanguageTool API Connectivité",
        status: "fail",
        message: "Impossible de contacter l'API LanguageTool",
        details: [String(e)],
      });
    }
  }

  // Test Spotify API connectivity
  const spotifyClientId = env.VITE_SPOTIFY_CLIENT_ID;
  const spotifyClientSecret = env.VITE_SPOTIFY_CLIENT_SECRET;
  if (spotifyClientId && spotifyClientSecret && !isPlaceholder(spotifyClientId)) {
    try {
      const authString = Buffer.from(`${spotifyClientId}:${spotifyClientSecret}`).toString("base64");
      const response = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${authString}`,
        },
        body: "grant_type=client_credentials",
        signal: AbortSignal.timeout(10000),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.access_token) {
          logResult({
            name: "Spotify API Connectivité",
            status: "pass",
            message: "Authentification Spotify réussie (client credentials)",
          });
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        logResult({
          name: "Spotify API Connectivité",
          status: "fail",
          message: `Échec authentification Spotify: ${response.status}`,
          details: [errorData.error_description || errorData.error || "Vérifiez vos credentials"],
        });
      }
    } catch (e) {
      logResult({
        name: "Spotify API Connectivité",
        status: "fail",
        message: "Impossible de contacter l'API Spotify",
        details: [String(e)],
      });
    }
  }

  // Test Google Maps API connectivity
  const mapsApiKey = env.VITE_GOOGLE_MAPS_API_KEY;
  if (mapsApiKey && !isPlaceholder(mapsApiKey)) {
    try {
      const response = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=Paris&key=${mapsApiKey}`,
        { signal: AbortSignal.timeout(10000) }
      );
      const data = await response.json();

      if (data.status === "OK") {
        logResult({
          name: "Google Maps API Connectivité",
          status: "pass",
          message: "API Google Maps accessible et clé valide",
        });
      } else if (data.status === "REQUEST_DENIED") {
        logResult({
          name: "Google Maps API Connectivité",
          status: "fail",
          message: "Clé API Google Maps invalide ou API non activée",
          details: [data.error_message || "Activez Geocoding API dans Google Cloud Console"],
        });
      } else {
        logResult({
          name: "Google Maps API Connectivité",
          status: "warning",
          message: `Réponse inattendue: ${data.status}`,
        });
      }
    } catch (e) {
      logResult({
        name: "Google Maps API Connectivité",
        status: "fail",
        message: "Impossible de contacter l'API Google Maps",
        details: [String(e)],
      });
    }
  }
}

function validateDependencies(): void {
  const nodeModulesPath = resolve(process.cwd(), "node_modules");
  const packageLockPath = resolve(process.cwd(), "package-lock.json");

  if (!existsSync(nodeModulesPath)) {
    logResult({
      name: "node_modules",
      status: "fail",
      message: "node_modules n'existe pas",
      details: ["Lance 'npm install' pour installer les dépendances"],
    });
    return;
  }

  if (!existsSync(packageLockPath)) {
    logResult({
      name: "package-lock.json",
      status: "warning",
      message: "package-lock.json n'existe pas",
      details: ["Lance 'npm install' pour générer le lock file"],
    });
  }

  // Vérifier quelques dépendances clés
  const keyDependencies = ["react", "vite", "@supabase/supabase-js", "typescript"];
  const missingDeps: string[] = [];

  for (const dep of keyDependencies) {
    const depPath = resolve(nodeModulesPath, dep);
    if (!existsSync(depPath)) {
      missingDeps.push(dep);
    }
  }

  if (missingDeps.length > 0) {
    logResult({
      name: "Dépendances",
      status: "fail",
      message: "Certaines dépendances clés manquent",
      details: missingDeps,
    });
  } else {
    logResult({
      name: "Dépendances",
      status: "pass",
      message: "Toutes les dépendances clés sont installées",
    });
  }
}

function validateGitConfiguration(): void {
  const isGitRepo = existsSync(resolve(process.cwd(), ".git"));

  if (!isGitRepo) {
    logResult({
      name: "Git Repository",
      status: "fail",
      message: "Ce n'est pas un dépôt Git",
    });
    return;
  }

  logResult({
    name: "Git Repository",
    status: "pass",
    message: "Dépôt Git initialisé",
  });

  // Vérifier la branche courante
  const branch = execCommand("git branch --show-current");
  if (branch) {
    logResult({
      name: "Branche Git",
      status: "pass",
      message: `Branche actuelle: ${branch}`,
    });
  }

  // Vérifier le remote
  const remote = execCommand("git remote -v");
  if (remote && remote.includes("github.com")) {
    logResult({
      name: "Remote Git",
      status: "pass",
      message: "Remote GitHub configuré",
    });
  } else {
    logResult({
      name: "Remote Git",
      status: "warning",
      message: "Aucun remote GitHub détecté",
    });
  }

  // Vérifier .gitignore pour .env
  const gitignorePath = resolve(process.cwd(), ".gitignore");
  if (existsSync(gitignorePath)) {
    const gitignore = readFileSync(gitignorePath, "utf-8");
    if (gitignore.includes(".env")) {
      logResult({
        name: "Sécurité .gitignore",
        status: "pass",
        message: ".env est dans .gitignore",
      });
    } else {
      logResult({
        name: "Sécurité .gitignore",
        status: "fail",
        message: ".env n'est PAS dans .gitignore - RISQUE DE SÉCURITÉ!",
      });
    }
  }
}

function validateProjectStructure(): void {
  const requiredFiles = [
    { path: "package.json", description: "Configuration npm" },
    { path: ".env.example", description: "Template des variables d'environnement" },
    { path: "REQUIREMENTS.md", description: "Spécifications du projet" },
  ];

  const optionalFiles = [
    { path: "vite.config.ts", description: "Configuration Vite" },
    { path: "tailwind.config.ts", description: "Configuration Tailwind" },
    { path: "tsconfig.json", description: "Configuration TypeScript" },
    { path: "src/", description: "Dossier source" },
  ];

  for (const file of requiredFiles) {
    const filePath = resolve(process.cwd(), file.path);
    if (existsSync(filePath)) {
      logResult({
        name: file.path,
        status: "pass",
        message: file.description,
      });
    } else {
      logResult({
        name: file.path,
        status: "fail",
        message: `Manquant - ${file.description}`,
      });
    }
  }

  for (const file of optionalFiles) {
    const filePath = resolve(process.cwd(), file.path);
    if (existsSync(filePath)) {
      logResult({
        name: file.path,
        status: "pass",
        message: file.description,
      });
    } else {
      logResult({
        name: file.path,
        status: "warning",
        message: `Non créé - ${file.description}`,
      });
    }
  }
}

async function validateSupabaseConnection(): Promise<void> {
  const env = parseEnvFile(resolve(process.cwd(), ".env"));
  const supabaseUrl = env.VITE_SUPABASE_URL;
  const supabaseKey = env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    logResult({
      name: "Connexion Supabase",
      status: "warning",
      message: "Variables Supabase non configurées, test de connexion ignoré",
    });
    return;
  }

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/`, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
    });

    if (response.ok) {
      logResult({
        name: "Connexion Supabase",
        status: "pass",
        message: "Connexion à Supabase réussie",
      });
    } else {
      logResult({
        name: "Connexion Supabase",
        status: "warning",
        message: `Réponse inattendue: ${response.status}`,
      });
    }
  } catch (e) {
    logResult({
      name: "Connexion Supabase",
      status: "fail",
      message: "Impossible de se connecter à Supabase",
      details: [String(e)],
    });
  }
}

function printSummary(): void {
  const passed = results.filter((r) => r.status === "pass").length;
  const warnings = results.filter((r) => r.status === "warning").length;
  const failed = results.filter((r) => r.status === "fail").length;

  logSection("Résumé");

  log(`  ${colors.green}${icons.check} ${passed} validations réussies${colors.reset}`);
  if (warnings > 0) {
    log(`  ${colors.yellow}${icons.warning} ${warnings} avertissements${colors.reset}`);
  }
  if (failed > 0) {
    log(`  ${colors.red}${icons.cross} ${failed} échecs${colors.reset}`);
  }

  log("");

  if (failed > 0) {
    log(
      `${colors.red}${colors.bold}${icons.cross} Configuration incomplète - corrige les erreurs avant de lancer ralph loop${colors.reset}`
    );
    process.exit(1);
  } else if (warnings > 0) {
    log(
      `${colors.yellow}${colors.bold}${icons.warning} Configuration partielle - certaines fonctionnalités peuvent ne pas fonctionner${colors.reset}`
    );
    log(`${colors.dim}  Tu peux quand même lancer ralph loop, mais vérifie les avertissements.${colors.reset}`);
  } else {
    log(
      `${colors.green}${colors.bold}${icons.check} Tout est prêt! Tu peux lancer ralph loop en toute confiance.${colors.reset}`
    );
  }

  log("");
}

// ============================================================================
// Main
// ============================================================================

async function main(): Promise<void> {
  log("");
  log(
    `${colors.bold}${colors.magenta}╔════════════════════════════════════════════════════════════╗${colors.reset}`
  );
  log(
    `${colors.bold}${colors.magenta}║        BandManager - Validation de Configuration           ║${colors.reset}`
  );
  log(
    `${colors.bold}${colors.magenta}╚════════════════════════════════════════════════════════════╝${colors.reset}`
  );

  logSection("Prérequis système");
  validateNodeVersion();
  validateNpmVersion();

  logSection("Fichiers de configuration");
  validateEnvFile();
  validateProjectStructure();

  validateEnvironmentVariables();

  logSection("Configuration MCP");
  validateMcpConfiguration();

  logSection("Connectivité MCP & APIs");
  await validateMcpConnectivity();

  logSection("Dépendances");
  validateDependencies();

  logSection("Git");
  validateGitConfiguration();

  logSection("Connectivité Base de Données");
  await validateSupabaseConnection();

  printSummary();
}

main().catch(console.error);
