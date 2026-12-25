export interface BranchNode {
  readonly ref: string;
  readonly title: string;
  readonly children?: readonly BranchNode[];
}

/**
 * Session branch tree (task 06.6). Rendered from the
 * native-session lineage API using opaque refs only.
 */
export function BranchTree({ nodes }: { nodes: readonly BranchNode[] }) {
  return (
    <ul className="branch-tree">
      {nodes.map((node) => (
        <li key={node.ref}>
          {node.title}
          {node.children ? <BranchTree nodes={node.children} /> : null}
        </li>
      ))}
    </ul>
  );
}
