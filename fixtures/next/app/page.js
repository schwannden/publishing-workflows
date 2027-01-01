import Link from 'next/link';

export const metadata = {
  title: 'Next fixture',
  description: 'Static export fixture for the publishing workflow.',
  alternates: { canonical: 'https://next.example.org/' },
};

export default function HomePage() {
  return (
    <main>
      <img src="/logo.svg" alt="Next fixture logo" width="64" height="64" />
      <h1>Next fixture</h1>
      <p>Static export fixture for the publishing workflow.</p>
      <nav>
        <Link href="/about/">About</Link>
      </nav>
    </main>
  );
}
