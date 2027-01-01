import Link from 'next/link';

export const metadata = {
  title: 'About | Next fixture',
  description: 'About the Next fixture.',
  alternates: { canonical: 'https://next.example.org/about/' },
};

export default function AboutPage() {
  return (
    <main>
      <img src="/logo.svg" alt="Next fixture logo" width="64" height="64" />
      <h1>About the Next fixture</h1>
      <p>This nested page is exported as a static about/index.html.</p>
      <nav>
        <Link href="/">Home</Link>
      </nav>
    </main>
  );
}
