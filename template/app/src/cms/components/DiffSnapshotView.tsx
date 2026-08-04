interface DiffSnapshot {
  old: Record<string, unknown>;
  new: Record<string, unknown>;
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") {
    return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  }
  return JSON.stringify(value);
}

export function DiffSnapshotView({ snapshot }: { snapshot: DiffSnapshot }) {
  const keys = Array.from(
    new Set([...Object.keys(snapshot.old ?? {}), ...Object.keys(snapshot.new ?? {})]),
  );

  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50">
          <tr>
            <th className="p-2 text-left font-medium">字段</th>
            <th className="p-2 text-left font-medium">修改前</th>
            <th className="p-2 text-left font-medium">修改后</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => {
            const oldValue = formatValue(snapshot.old?.[key]);
            const newValue = formatValue(snapshot.new?.[key]);
            const changed = oldValue !== newValue;
            return (
              <tr key={key} className="border-t">
                <td className="text-muted-foreground p-2 font-mono text-xs">{key}</td>
                <td className={`p-2 ${changed ? "bg-red-50 dark:bg-red-950/30" : ""}`}>
                  {oldValue}
                </td>
                <td className={`p-2 ${changed ? "bg-green-50 dark:bg-green-950/30" : ""}`}>
                  {newValue}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
