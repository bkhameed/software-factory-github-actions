import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// A relative base lets the same build work on GitHub Pages and on a local server.
export default defineConfig({ base: './', plugins: [react()] });
