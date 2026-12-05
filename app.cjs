// cPanel "Setup Node.js App" (Passenger) üçün başlanğıc faylı. Əsas kod ES modulu olduğu üçün dinamik yüklənir.
import('./server/index.js').catch((err) => {
  console.error(err);
  process.exit(1);
});
