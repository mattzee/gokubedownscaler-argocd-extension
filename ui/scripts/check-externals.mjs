// Reads webpack's stats JSON on stdin and fails unless React is a webpack
// external and neither React nor ReactDOM is bundled. Argo CD provides both
// as globals; a bundled copy would clash with Argo's.
let input = '';
process.stdin.on('data', d => (input += d));
process.stdin.on('end', () => {
    const names = JSON.parse(input).modules.map(m => m.name);
    if (!names.includes('external "React"')) {
        console.error('dist-check: React is not a webpack external');
        process.exit(1);
    }
    if (names.some(n => /node_modules\/react(-dom)?\//.test(n))) {
        console.error('dist-check: React or ReactDOM is bundled');
        process.exit(1);
    }
});
