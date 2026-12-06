#!/usr/bin/env node
'use strict';

const { program } = require('commander');
const inquirer = require('inquirer');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const chalk = require('chalk');
const ora = require('ora');
const { createClient } = require('@supabase/supabase-js');

// ═══════ কনফিগ ═══════
const SUPABASE_URL = 'https://drfpmrldruqdsjupmonu.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRyZnBtcmxkcnVxZHNqdXBtb251Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NzYwMzcsImV4cCI6MjExMjA1MjAzN30.9OmEZW0QKv76D0bxbOnb0AxRhHdtV0hMPUlcVmBP3ho';
const SDK_URL = 'https://esara.vercel.app/push.js';
const CONFIG_PATH = path.join(os.homedir(), '.esara-config.json');

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ═══════ হেল্পার ═══════
async function loadConfig() {
  try { return await fs.readJson(CONFIG_PATH); }
  catch { return null; }
}

async function saveConfig(cfg) {
  await fs.writeJson(CONFIG_PATH, cfg, { spaces: 2 });
}

async function restoreSession(cfg) {
  if (!cfg || !cfg.access_token) return false;
  const { data, error } = await supabase.auth.setSession({
    access_token: cfg.access_token,
    refresh_token: cfg.refresh_token,
  });
  return !error && !!data.session;
}

function findProjectRoot() {
  const cwd = process.cwd();
  const candidates = [
    { dir: cwd, html: path.join(cwd, 'index.html'), www: cwd },
    { dir: cwd, html: path.join(cwd, 'www', 'index.html'), www: path.join(cwd, 'www') },
    { dir: cwd, html: path.join(cwd, 'public', 'index.html'), www: path.join(cwd, 'public') },
    { dir: cwd, html: path.join(cwd, 'src', 'index.html'), www: path.join(cwd, 'src') },
    { dir: path.join(cwd, '..'), html: path.join(cwd, '..', 'www', 'index.html'), www: path.join(cwd, '..', 'www') },
  ];
  for (const c of candidates) {
    if (fs.existsSync(c.html)) return c;
  }
  return null;
}

function findAndroidAppDir() {
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, 'android', 'app'),
    path.join(cwd, '..', 'android', 'app'),
    path.join(cwd, 'app'),
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}

function findAndroidDir() {
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, 'android'),
    path.join(cwd, '..', 'android'),
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}

// ═══════ google-services.json হ্যান্ডলার ═══════
async function downloadGoogleServices(project, projectRoot) {
  const spinner = ora('Downloading google-services.json...').start();
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session.access_token;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/getGoogleServices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({ appId: project.app_id }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    const androidApp = findAndroidAppDir();
    const rootPath = path.join(projectRoot.dir, 'google-services.json');

    if (androidApp) {
      // ✅ PRIMARY: android/app/ আছে
      const gsPath = path.join(androidApp, 'google-services.json');
      await fs.writeJson(gsPath, data.googleServicesJson, { spaces: 2 });
      spinner.succeed(chalk.green('google-services.json → ' + path.relative(process.cwd(), gsPath)));

      // পুরোনো root কপি থাকলে মুছে দাও
      if (fs.existsSync(rootPath)) {
        await fs.remove(rootPath);
      }
    } else {
      // ⚠️ FALLBACK: android/app/ নেই → প্রজেক্ট রুটে সেভ করো
      await fs.writeJson(rootPath, data.googleServicesJson, { spaces: 2 });
      spinner.warn(chalk.yellow('android/app/ not found — saved to project root'));
      console.log(chalk.cyan('\n📋 google-services.json → project root'));
      console.log(chalk.white('\nComplete these steps:'));
      console.log(chalk.gray('  1. npx cap add android'));
      console.log(chalk.gray('  2. npx esara-cli init   ← auto-moves the file to android/app/'));
      console.log(chalk.gray('  3. npx cap sync android\n'));
    }
  } catch (err) {
    spinner.warn(chalk.yellow('google-services.json failed: ' + err.message));
  }
}

// ═══════ auto-move helper ═══════
async function autoMoveGoogleServices(projectRoot) {
  const rootPath = path.join(projectRoot.dir, 'google-services.json');
  const androidApp = findAndroidAppDir();
  if (!androidApp || !fs.existsSync(rootPath)) return;

  const targetPath = path.join(androidApp, 'google-services.json');
  if (!fs.existsSync(targetPath)) {
    await fs.move(rootPath, targetPath, { overwrite: false });
    console.log(chalk.green('✓ Moved google-services.json → android/app/'));
  }
}

// ═══════ কমান্ড: login ═══════
async function loginCommand() {
  console.log(chalk.cyan.bold('\n🥂 Esara — Login\n'));

  const { email, password } = await inquirer.prompt([
    { type: 'input', name: 'email', message: 'Email:' },
    { type: 'password', name: 'password', message: 'Password:', mask: '*' },
  ]);

  const spinner = ora('Signing in...').start();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    spinner.fail(chalk.red('Login failed: ' + error.message));
    process.exit(1);
  }

  await saveConfig({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    user_id: data.user.id,
    email: data.user.email,
  });

  spinner.succeed(chalk.green('Logged in as ' + data.user.email));
}

// ═══════ কমান্ড: init ═══════
async function initCommand() {
  console.log(chalk.cyan.bold('\n🥂 Esara — Zero-config Setup\n'));

  // সেশন চেক
  let cfg = await loadConfig();
  let loggedIn = await restoreSession(cfg);

  if (!loggedIn) {
    console.log(chalk.yellow('Not logged in. Please sign in:\n'));
    await loginCommand();
    cfg = await loadConfig();
    await restoreSession(cfg);
  } else {
    console.log(chalk.gray('✓ Logged in as ' + cfg.email));
  }

  // প্রজেক্ট লিস্ট
  const projSpinner = ora('Loading projects...').start();
  const { data: projects, error: projErr } = await supabase
    .from('projects')
    .select('app_id, public_key, created_at, google_services_json')
    .order('created_at', { ascending: false });

  if (projErr || !projects || projects.length === 0) {
    projSpinner.fail(chalk.red('No projects found. Create one at https://esara.vercel.app'));
    process.exit(1);
  }
  projSpinner.succeed(chalk.green(`${projects.length} project(s) found`));

  // প্রজেক্ট বাছাই
  const { selectedAppId } = await inquirer.prompt([{
    type: 'list',
    name: 'selectedAppId',
    message: 'Select a project:',
    choices: projects.map(p => ({
      name: `${p.app_id}  ${p.google_services_json ? chalk.green('✓ ready') : chalk.yellow('⚠ no google-services.json')}`,
      value: p.app_id,
    })),
  }]);

  const project = projects.find(p => p.app_id === selectedAppId);

  // প্রজেক্ট রুট
  const projectRoot = findProjectRoot();
  if (!projectRoot) {
    console.log(chalk.yellow('\n⚠️  index.html not found in this directory.'));
    console.log(chalk.gray('Run this from your Capacitor project root.\n'));
    console.log(chalk.cyan(`Manual setup — add before </body>:\n`));
    console.log(chalk.white(`  <script src="${SDK_URL}?app=${project.app_id}&key=${project.public_key}"></script>\n`));
    process.exit(1);
  }

  // 🔄 আগের রানে root-এ সেভ হওয়া google-services.json অটো সরাও
  await autoMoveGoogleServices(projectRoot);

  // push.js ডাউনলোড
  const dlSpinner = ora('Downloading push.js...').start();
  try {
    const res = await fetch(SDK_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const sdkCode = await res.text();
    const sdkPath = path.join(projectRoot.www, 'push.js');
    await fs.writeFile(sdkPath, sdkCode);
    dlSpinner.succeed(chalk.green('push.js → ' + path.relative(process.cwd(), sdkPath)));
  } catch (err) {
    dlSpinner.fail(chalk.red('push.js download failed: ' + err.message));
    process.exit(1);
  }

  // index.html প্যাচ
  const htmlSpinner = ora('Patching index.html...').start();
  try {
    let html = await fs.readFile(projectRoot.html, 'utf8');
    html = html.replace(/<script[^>]*src="[^"]*push\.js[^"]*"[^>]*><\/script>\s*/g, '');
    const tag = `  <script src="${SDK_URL}?app=${project.app_id}&key=${project.public_key}"></script>\n`;
    if (html.includes('</body>')) {
      html = html.replace('</body>', `${tag}</body>`);
    } else {
      html = html + '\n' + tag;
    }
    await fs.writeFile(projectRoot.html, html);
    htmlSpinner.succeed(chalk.green('index.html patched'));
  } catch (err) {
    htmlSpinner.fail(chalk.red('index.html patch failed: ' + err.message));
  }

  // google-services.json
  if (project.google_services_json) {
    await downloadGoogleServices(project, projectRoot);
  } else {
    console.log(chalk.yellow('\n⚠️  No google-services.json uploaded on dashboard.'));
    console.log(chalk.gray('Upload it at https://esara.vercel.app to enable Android push.\n'));
  }

  // @capacitor/push-notifications চেক
  const pkgPath = path.join(projectRoot.dir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = await fs.readJson(pkgPath);
    const hasPlugin = pkg.dependencies && pkg.dependencies['@capacitor/push-notifications'];
    if (!hasPlugin) {
      console.log(chalk.yellow('\n⚠️  @capacitor/push-notifications not installed.'));
      console.log(chalk.gray('Run: npm install @capacitor/push-notifications\n'));
    } else {
      console.log(chalk.gray('✓ @capacitor/push-notifications installed'));
    }
  }

  // Android ফোল্ডার চেক
  const androidDir = findAndroidDir();
  if (!androidDir) {
    console.log(chalk.yellow('\n⚠️  Android platform not added yet.'));
    console.log(chalk.gray('Run: npx cap add android\n'));
  } else {
    console.log(chalk.gray('✓ Android platform detected'));
  }

  // capacitor.config.json চেক
  const capPath = path.join(projectRoot.dir, 'capacitor.config.json');
  if (fs.existsSync(capPath)) {
    console.log(chalk.gray('✓ capacitor.config.json detected'));
  }

  // সম্পূর্ণ
  console.log(chalk.green.bold('\n✅ Setup complete!\n'));
  console.log(chalk.white('Next steps:'));
  console.log(chalk.gray('  1. npx cap sync android'));
  console.log(chalk.gray('  2. npx cap open android'));
  console.log(chalk.gray('  3. Build & run'));
  console.log(chalk.gray('  4. Trigger: document.getElementById("btn").esara();\n'));
  console.log(chalk.gray('Project: ' + project.app_id));
}

// ═══════ কমান্ড: whoami ═══════
async function whoamiCommand() {
  const cfg = await loadConfig();
  if (!cfg || !cfg.email) {
    console.log(chalk.yellow('Not logged in. Run: npx esara-cli login'));
    return;
  }
  console.log(chalk.green('Logged in as: ' + cfg.email));
}

// ═══════ কমান্ড: logout ═══════
async function logoutCommand() {
  try { await fs.remove(CONFIG_PATH); } catch {}
  console.log(chalk.green('Logged out.'));
}

// ═══════ রেজিস্ট্রেশন ═══════
program
  .name('esara-cli')
  .description('Esara CLI — push notifications, made simple')
  .version('1.0.1');

program.command('init').description('Set up Esara in your project').action(initCommand);
program.command('login').description('Log in to your account').action(loginCommand);
program.command('logout').description('Log out').action(logoutCommand);
program.command('whoami').description('Show current user').action(whoamiCommand);

program.parse(process.argv);

if (!process.argv.slice(2).length) {
  program.outputHelp();
}
