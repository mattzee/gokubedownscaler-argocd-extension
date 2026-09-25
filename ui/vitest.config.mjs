import {defineConfig} from 'vitest/config';

export default defineConfig({
    test: {
        include: ['test/unit/**/*.test.ts'],
        environment: 'node',
        // The rules take explicit zones; pin the process zone so nothing that
        // falls back to it depends on the machine running the tests.
        env: {TZ: 'UTC'}
    }
});
