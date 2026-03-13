const { execSync } = require('child_process');
try {
    const output = execSync('npx playwright test e2e/concerts.spec.ts --project=chromium --reporter=json', { encoding: 'utf-8' });
    require('fs').writeFileSync('pw-result.json', output);
} catch (error) {
    require('fs').writeFileSync('pw-result.json', error.stdout);
}
