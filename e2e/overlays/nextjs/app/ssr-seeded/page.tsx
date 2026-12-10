import SsrSeededClient from './ssr-client';

export const dynamic = 'force-dynamic';

export default async function SsrSeededPage({
  searchParams,
}: {
  searchParams: Promise<{ seed?: string }>;
}) {
  const { seed = 'anonymous' } = await searchParams;
  return <SsrSeededClient seed={seed} />;
}
