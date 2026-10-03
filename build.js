// Builds the site from src/.  Run: node build.js
// Writes index.html (the GitHub Pages site) at the repository root.
const fs = require('fs');
const path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const page = read('src/page.html')
  .replace('/*@@ENGINE@@*/', () => read('src/engine.js'))
  .replace('/*@@APP@@*/', () => read('src/app.js'))
  .replace('@@DATE@@', date);
const [head, body] = page.split('<!--@@BODY@@-->');

const icon = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#036"/><path d="M9 3.3H23L30 16L23 28.7H9L2 16Z" fill="none" stroke="#fff" stroke-width="2.5"/><circle cx="16" cy="16" r="3.5" fill="#f90"/></svg>');

const site = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="A universal image archive after Jonathan Basile's Babel Image Archives.">
<meta property="og:title" content="Pinacotheca of Babel">
<meta property="og:description" content="A universal image archive after Jonathan Basile's Babel Image Archives.">
<link rel="icon" href="${icon}">
${head.trim()}
<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}img{max-width:100%}</style>
</head>
<body>
${body.trim()}
</body>
</html>
`;

fs.writeFileSync(path.join(__dirname, 'index.html'), site);
fs.mkdirSync(path.join(__dirname, 'preview'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'preview/pinacotheca.html'), head.trim() + '\n' + body.trim() + '\n');
console.log('wrote index.html (' + (site.length / 1024).toFixed(1) + ' KB), last updated ' + date);
