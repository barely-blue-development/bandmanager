const { execSync } = require('child_process');
try {
    execSync('npx cross-env CI=1 playwright test e2e/concerts.spec.ts --reporter=json', {
        env: { ...process.env, CI: '1' },
        encoding: 'utf-8'
    });
} catch (e) {
    const fs = require('fs');
    fs.writeFileSync('e2e-err.json', e.stdout);
}
