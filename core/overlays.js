import { initMenu, renderMenu } from "../menu.js";
import { initDiff, renderDiff, closeDiff } from "../diff.js";
import { initRebase, renderRebase, closeRebase } from "../rebase.js";
import { initForce, renderForce } from "../force.js";
import { initWorkFiles, renderWorkFiles, closeWorkFiles } from "../work.js";
import { initRequest, renderRequest, closeRequest } from "../request.js";
import { initCompare, renderCompare, closeCompare } from "../compare.js";
import { initFileMenu, renderFileMenu, closeFileMenu } from "../file-menu.js";
import { initHistory, renderHistory, closeHistory } from "../history.js";
import { initRestore, renderRestore, closeRestore } from "../restore.js";
import { initManager, renderManager, closeManager } from "../refs/manager.js";
import { initTagForm, renderTagForm, closeTagForm } from "../refs/tag-form.js";
import { initTagDetails, renderTagDetails } from "../refs/tag-details.js";
import { initReleaseNotes, renderReleaseNotes, closeReleaseNotes } from "../refs/release.js";
import { initRecovery, renderRecovery, closeRecovery } from "../recovery/center.js";
import { initTrees, renderTrees, closeTrees } from "../trees/manager.js";
import { initCreate, renderCreate, closeCreate } from "../trees/create.js";
import { initBranchActions, renderBranchActions, closeBranchActions } from "../refs/actions.js";

const routes = [
  ["trees", { init: initTrees, render: renderTrees, close: closeTrees }],
  ["treeCreate", { init: initCreate, render: renderCreate, close: closeCreate }],
  ["branchActions", { init: initBranchActions, render: renderBranchActions, close: closeBranchActions }],
  ["tagForm", { init: initTagForm, render: renderTagForm, close: closeTagForm }],
  ["tagDetails", { init: initTagDetails, render: renderTagDetails }],
  ["releaseNotes", { init: initReleaseNotes, render: renderReleaseNotes, close: closeReleaseNotes }],
  ["recovery", { init: initRecovery, render: renderRecovery, close: closeRecovery }],
  ["refsManager", { init: initManager, render: renderManager, close: closeManager }],
  ["menu", { init: initMenu, render: renderMenu }],
  ["diff", { init: initDiff, render: renderDiff, close: closeDiff }],
  ["rebase", { init: initRebase, render: renderRebase, close: closeRebase }],
  ["forcePush", { init: initForce, render: renderForce }],
  ["workFiles", { init: initWorkFiles, render: renderWorkFiles, close: closeWorkFiles }],
  ["createRequest", { init: initRequest, render: renderRequest, close: closeRequest }],
  ["compare", { init: initCompare, render: renderCompare, close: closeCompare }],
  ["fileMenu", { init: initFileMenu, render: renderFileMenu, close: closeFileMenu }],
  ["history", { init: initHistory, render: renderHistory, close: closeHistory }],
  ["restore", { init: initRestore, render: renderRestore, close: closeRestore }],
];

export function overlayFor(props) {
  return routes.find(([key]) => props?.[key])?.[1];
}
