// cPanel "Setup Node.js App" (Passenger) üçün başlanğıc faylı. Əsas kod ES modulu olduğu üçün dinamik yüklənir.
// Paylaşımlı hostinqdə proses (thread) limiti var: libuv thread hovuzunu kiçildirik (ilk istifadədən əvvəl təyin olunmalıdır).
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = '2';
import('./server/index.js').catch((err) => {
  console.error(err);
  process.exit(1);
});
