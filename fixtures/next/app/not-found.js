import Link from 'next/link';

export default function NotFound() {
  return (
    <main>
      <img src="/logo.svg" alt="Next fixture logo" width="64" height="64" />
      <h1>Page not found</h1>
      <p>The requested page does not exist.</p>
      <nav>
        <Link href="/">Home</Link>
      </nav>
    </main>
  );
}
