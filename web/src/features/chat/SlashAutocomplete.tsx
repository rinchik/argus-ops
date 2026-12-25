/**
 * Slash autocomplete (task 06.6). Suggests only reviewed
 * commands and loaded skills — never arbitrary extension
 * commands from the wire.
 */
export function SlashAutocomplete({
  input,
  commands,
  skills,
}: {
  input: string;
  commands: readonly string[];
  skills: readonly string[];
}) {
  if (!input.startsWith('/')) return null;
  const query = input.slice(1).toLowerCase();
  const matches = [...commands, ...skills].filter((name) => name.toLowerCase().startsWith(query));
  if (matches.length === 0) return null;
  return (
    <ul className="slash-autocomplete" role="listbox">
      {matches.map((match) => (
        <li key={match} role="option">
          /{match}
        </li>
      ))}
    </ul>
  );
}
