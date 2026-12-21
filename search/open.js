import { openOverlay } from "herdr";
import { key } from "../core/repository.js";
import { formatQuery } from "./query.js";

export function openAdvanced({ root, on }, path, text, query) {
  const criteria = [];
  if (path) criteria.push({ key: 'file', value: path });
  if (text?.trim()) criteria.push({ key: 'code', value: text });
  openOverlay({ mod: 'git-tree', kind: 'window', key: 'git-tree-advanced', width: 1080, height: 720,
    props: { advancedSearch: true, root, on, sourceKey: key(), query: query ?? formatQuery(criteria) } });
}
