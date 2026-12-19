const path = require('path');

// One harness host per React version Argo CD ships. Each resolves react and
// react-dom from its own package (react16/, react19/), whose peer dependencies
// would conflict in one package.json. Development builds, so React's warnings
// reach the console, where the specs fail on them.
const host = version => ({
    name: `react${version}`,
    mode: 'development',
    devtool: false,
    entry: path.join(__dirname, `host${version}.js`),
    output: {
        path: path.join(__dirname, 'dist'),
        filename: `host-react${version}.js`
    },
    resolve: {
        alias: {
            'react': path.join(__dirname, `react${version}`, 'node_modules', 'react'),
            'react-dom': path.join(__dirname, `react${version}`, 'node_modules', 'react-dom')
        }
    }
});

module.exports = [host(16), host(19)];
