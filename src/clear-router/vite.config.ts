import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
	plugins: [react()],

	build: {
		target: 'es2020',

		lib: {
			entry: {
				index: resolve(import.meta.dirname, 'index.ts'),
				testing: resolve(import.meta.dirname, 'testing.ts'),
			},
			formats: ['es'],
			fileName: (_format, entryName) => `${entryName}.js`,
		},

		rolldownOptions: {
			external: ['react', 'react-dom', 'react/jsx-runtime'],

			output: {
				format: 'es',
				entryFileNames: '[name].js',
				chunkFileNames: 'chunks/[name].js',
				preserveModules: false,
			},
		},

		minify: false,
		sourcemap: false,
	},

	optimizeDeps: {
		exclude: ['react', 'react-dom'],
	},
	ssr: {
		noExternal: ['react', 'react-dom'],
	},
});
