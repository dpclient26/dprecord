const fs = require('fs');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');

const files = [
    { src: 'src/auth.source.js', dest: 'js/auth.js' },
    { src: 'src/login.source.js', dest: 'js/login.js' },
    { src: 'src/app.source.js', dest: 'js/app.js' },
    { src: 'src/admin.source.js', dest: 'js/admin.js' },
];

const options = {
    compact: true,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false,
    selfDefending: false,
    stringArray: true,
    stringArrayEncoding: ['base64'],
    stringArrayThreshold: 0.75,
    splitStrings: true,
    splitStringsChunkLength: 10,
};

for (const { src, dest } of files) {
    const srcPath = path.join(__dirname, src);
    const destPath = path.join(__dirname, dest);
    const code = fs.readFileSync(srcPath, 'utf8');
    const result = JavaScriptObfuscator.obfuscate(code, options);
    fs.writeFileSync(destPath, result.getObfuscatedCode(), 'utf8');
    console.log(`Built: ${dest}`);
}