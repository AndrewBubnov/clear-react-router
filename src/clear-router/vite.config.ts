import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
	plugins: [react()],

	build: {
		target: 'es2020',

		lib: {
			entry: resolve(import.meta.dirname, 'index.ts'),
			formats: ['es'],
			fileName: () => 'index.js',
		},

		rolldownOptions: {
			external: ['react', 'react-dom', 'react/jsx-runtime'],

			output: {
				format: 'es',
				entryFileNames: 'index.js',
				chunkFileNames: 'chunks/[name].js',
				preserveModules: false,
			},
		},

		minify: false,
		sourcemap: false,
	},

	define: {
		'process.env.NODE_ENV': '"production"',
	},
	optimizeDeps: {
		exclude: ['react', 'react-dom'],
	},
	ssr: {
		noExternal: ['react', 'react-dom'],
	},
});
