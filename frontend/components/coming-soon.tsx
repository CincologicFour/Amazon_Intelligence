/** Honest placeholder for a sidebar link that isn't built yet — shows something instead of a blank/404 page. */
export function ComingSoon({ title, description }: { title: string; description: string }) {
  return (
    <div className="max-w-xl">
      <h1 className="text-xl font-semibold mb-2">{title}</h1>
      <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-600">
        <p className="font-medium text-neutral-800 mb-1">Coming soon</p>
        <p>{description}</p>
      </div>
    </div>
  );
}