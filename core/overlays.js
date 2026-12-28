import { initMenu, renderMenu, closeMenu } from "../menu.js";
import { initDiff, renderDiff, closeDiff } from "../diff/diff.js";
import { initRebase, renderRebase, closeRebase } from "../rebase/rebase.js";
import { initForce, renderForce } from "../remote/force.js";
import { initWorkFiles, renderWorkFiles, closeWorkFiles } from "../staging/work.js";
import { initConflict, renderConflict, closeConflict } from "../staging/conflict.js";
import { initRequest, renderRequest, closeRequest } from "../providers/request.js";
import { initCompare, renderCompare, closeCompare } from "../compare/compare.js";
import { initFileMenu, renderFileMenu, closeFileMenu } from "../views/file-menu.js";
import { initTools, renderTools } from "../views/toolbar.js";
import { initHistory, renderHistory, closeHistory } from "../history/history.js";
import { initRestore, renderRestore, closeRestore } from "../history/restore.js";
import { initManager, renderManager, closeManager } from "../refs/manager.js";
import { initTagForm, renderTagForm, closeTagForm } from "../refs/tag-form.js";
import { initTagDetails, renderTagDetails, closeTagDetails } from "../refs/tag-details.js";
import { initReleaseNotes, renderReleaseNotes, closeReleaseNotes } from "../refs/release.js";
import { initRecovery, renderRecovery, closeRecovery } from "../recovery/center.js";
import { initStashes, renderStashes, closeStashes } from "../stash/manager.js";
import { initTrees, renderTrees, closeTrees } from "../trees/manager.js";
import { initCreate, renderCreate, closeCreate } from "../trees/create.js";
import { initBranchActions, renderBranchActions, closeBranchActions } from "../refs/actions.js";
import { initAdvanced, renderAdvanced, closeAdvanced } from "../search/manager.js";
import { initReleaseLine, renderReleaseLine, closeReleaseLine } from "../release/manager.js";

const routes = [
  ["repositoryTools", { init: initTools, render: renderTools }],
  ["advancedSearch", { init: initAdvanced, render: renderAdvanced, close: closeAdvanced }],
  ["trees", { init: initTrees, render: renderTrees, close: closeTrees }],
  ["treeCreate", { init: initCreate, render: renderCreate, close: closeCreate }],
  ["branchActions", { init: initBranchActions, render: renderBranchActions, close: closeBranchActions }],
  ["tagForm", { init: initTagForm, render: renderTagForm, close: closeTagForm }],
  ["tagDetails", { init: initTagDetails, render: renderTagDetails, close: closeTagDetails }],
  ["releaseNotes", { init: initReleaseNotes, render: renderReleaseNotes, close: closeReleaseNotes }],
  ["releaseLine", { init: initReleaseLine, render: renderReleaseLine, close: closeReleaseLine }],
  ["recovery", { init: initRecovery, render: renderRecovery, close: closeRecovery }],
  ["stashManager", { init: initStashes, render: renderStashes, close: closeStashes }],
  ["refsManager", { init: initManager, render: renderManager, close: closeManager }],
  ["menu", { init: initMenu, render: renderMenu, close: closeMenu }],
  ["diff", { init: initDiff, render: renderDiff, close: closeDiff }],
  ["rebase", { init: initRebase, render: renderRebase, close: closeRebase }],
  ["forcePush", { init: initForce, render: renderForce }],
  ["workFiles", { init: initWorkFiles, render: renderWorkFiles, close: closeWorkFiles }],
  ["conflict", { init: initConflict, render: renderConflict, close: closeConflict }],
  ["createRequest", { init: initRequest, render: renderRequest, close: closeRequest }],
  ["compare", { init: initCompare, render: renderCompare, close: closeCompare }],
  ["fileMenu", { init: initFileMenu, render: renderFileMenu, close: closeFileMenu }],
  ["history", { init: initHistory, render: renderHistory, close: closeHistory }],
  ["restore", { init: initRestore, render: renderRestore, close: closeRestore }],
];

export function overlayFor(props) {
  return routes.find(([key]) => props?.[key])?.[1];
}
