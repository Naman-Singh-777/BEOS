/* The old GitHub Pages address has no backend, so send visitors to the live site. */
if (/\.github\.io$/.test(location.hostname)) location.replace('https://twinergy-naman-c4fe.vercel.app' + location.pathname.replace(/^\/BEOS/i, '') + location.search + location.hash);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.search.includes('sw'))) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
