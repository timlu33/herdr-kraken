// File keys are the original diff indices (including duplicate paths). Negative
// keys identify folders, so a deleted file and its new directory can coexist.
export class FileTree {
  constructor(files) {
    this.files = files;
    this.root = [];
    this.folders = [];
    const directories = new Map();
    this.leaves = files.map(({ path }, index) => {
      let parent = null, start = 0, depth = 0;
      for (let end = path.indexOf("/"); end >= 0 && end < path.length - 1; end = path.indexOf("/", start)) {
        const prefix = path.slice(0, end);
        let folder = directories.get(prefix);
        if (!folder) {
          folder = { key: -1 - this.folders.length, name: path.slice(start, end), parent, depth,
            children: [], count: 0, collapsed: false };
          directories.set(prefix, folder);
          this.folders.push(folder);
          (parent?.children ?? this.root).push(folder);
        }
        ++folder.count;
        parent = folder;
        start = end + 1;
        ++depth;
      }
      const leaf = { key: index, name: path.slice(start), parent, depth };
      (parent?.children ?? this.root).push(leaf);
      return leaf;
    });
    this.flatten();
  }

  flatten() {
    const rows = [];
    const visit = nodes => {
      for (const node of nodes) {
        node.row = rows.length;
        rows.push(node);
        if (node.children && !node.collapsed) visit(node.children);
      }
    };
    visit(this.root);
    this.rows = rows;
  }

  toggle(key) {
    const folder = this.folders[-1 - key];
    folder.collapsed = !folder.collapsed;
    this.flatten();
  }

  // Changing files reveals only that path; an ordinary redraw must not undo
  // a user's explicit collapse of the folder containing the current file.
  select(index) {
    this.index = index;
    const leaf = this.leaves[index];
    let changed = false;
    for (let p = leaf.parent; p; p = p.parent) {
      if (p.collapsed) { p.collapsed = false; changed = true; }
    }
    if (changed) this.flatten();
    return leaf.row;
  }

  selectedRow() {
    let node = this.leaves[this.index];
    for (let p = node.parent; p; p = p.parent) if (p.collapsed) node = p;
    return node;
  }
}
