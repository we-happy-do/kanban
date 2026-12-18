export type ActionAuthTier =
  | 'public-auth'
  | 'self-user'
  | 'workspace-admin'
  | 'project-read'
  | 'project-write'
  | 'project-admin'
  | 'project-or-workspace-admin';

export type ArchivedProjectPolicy = 'reject' | 'allow' | 'n/a';

export type ActionPermissionEntry = {
  authTier: ActionAuthTier;
  archivedPolicy: ArchivedProjectPolicy;
  domainTarget: string;
};

export const ACTION_PERMISSION_MATRIX: Record<string, Record<string, ActionPermissionEntry>> = {
  'src/actions/auth.ts': {
    signIn: {
      authTier: 'public-auth',
      archivedPolicy: 'n/a',
      domainTarget: 'src/server/accounts/auth.ts#login',
    },
    changePasswordAction: {
      authTier: 'self-user',
      archivedPolicy: 'n/a',
      domainTarget: 'src/server/accounts/auth.ts#changePassword',
    },
    signOut: {
      authTier: 'public-auth',
      archivedPolicy: 'n/a',
      domainTarget: 'src/server/accounts/auth.ts#logout',
    },
  },
  'src/actions/admin.ts': {
    administerWorkspace: {
      authTier: 'workspace-admin',
      archivedPolicy: 'n/a',
      domainTarget:
        'src/server/accounts/admin.ts#createAccount,resetAccount,disableAccount,setWorkspaceAdmin,supplementProjectAdmin;src/server/projects/access.ts#createProject;src/server/integrations/workspace-tokens.ts#issueWorkspaceToken,revokeWorkspaceToken',
    },
  },
  'src/actions/attachments.ts': {
    deleteAttachmentAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/attachments.ts#deleteItemAttachment',
    },
  },
  'src/actions/collaboration.ts': {
    createCommentAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#createComment',
    },
    updateCommentAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#updateComment',
    },
    deleteCommentAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#deleteComment',
    },
    loadMoreCommentsAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/comments.ts#listItemComments',
    },
    addChecklistAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#addChecklistItem',
    },
    updateChecklistAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#updateChecklistItem',
    },
    reorderChecklistAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#reorderChecklistItem',
    },
    reorderChecklistsAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#reorderChecklists',
    },
    deleteChecklistAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/comments.ts#deleteChecklistItem',
    },
  },
  'src/actions/my-tasks.ts': {
    updateMyTaskStatusAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/my-tasks.ts#updateMyTaskStatus',
    },
    getMyTaskDetailAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/detail.ts#loadItemDetailPayload',
    },
    saveMyTaskDetailAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#editItem',
    },
    changeMyTaskArchiveAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#archiveItem,restoreItem',
    },
  },
  'src/actions/project-custom-fields.ts': {
    saveCustomFieldAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/custom-fields.ts#saveCustomField',
    },
    reorderCustomFieldAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/custom-fields.ts#reorderCustomField',
    },
    reorderCustomFieldsAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/custom-fields.ts#reorderCustomFields',
    },
    saveRequiredBuiltinFieldsAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/custom-fields.ts#saveRequiredBuiltinFields',
    },
  },
  'src/actions/project-lifecycle.ts': {
    updateProjectProfileAction: {
      authTier: 'project-or-workspace-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/projects/lifecycle.ts#updateProjectProfile',
    },
    setProjectArchivedAction: {
      authTier: 'project-or-workspace-admin',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/projects/lifecycle.ts#setProjectArchived',
    },
    loadProjectDeletionSummaryAction: {
      authTier: 'workspace-admin',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/projects/lifecycle.ts#getProjectDeletionSummary',
    },
    deleteProjectAction: {
      authTier: 'workspace-admin',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/projects/lifecycle.ts#deleteProject',
    },
    toggleProjectFavoriteAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/projects/favorites.ts#setProjectFavorite',
    },
    updateWorkspaceProjectAdminAction: {
      authTier: 'workspace-admin',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/accounts/admin.ts#updateWorkspaceProjectAdmin',
    },
    saveProjectItemTemplateAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/projects/item-templates.ts#saveProjectItemTemplate',
    },
  },
  'src/actions/project-rollover.ts': {
    loadRolloverPreviewAction: {
      authTier: 'project-admin',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/rollover.ts#getRolloverPreview',
    },
    executeRolloverAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/rollover.ts#rolloverIteration',
    },
  },
  'src/actions/project-tokens.ts': {
    issueProjectToken: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/integrations/tokens.ts#issueToken',
    },
    revokeProjectToken: {
      authTier: 'project-admin',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/integrations/tokens.ts#revokeToken',
    },
  },
  'src/actions/project-views.ts': {
    setScopeAction: {
      authTier: 'project-write',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/views/preferences.ts#rememberScope',
    },
    changeSavedView: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/views/preferences.ts#saveView,deleteView',
    },
  },
  'src/actions/project-workflows.ts': {
    setTypeDefaultAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/workflows.ts#setTypeDefaultStatus',
    },
    saveWorkflowRulesAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/workflows.ts#saveWorkflowRules',
    },
    previewTemplateAction: {
      authTier: 'project-admin',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/templates.ts#previewApplyWorkflowTemplate',
    },
    applyTemplateAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/templates.ts#applyWorkflowTemplate',
    },
    saveTemplateAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/templates.ts#saveWorkflowTemplate',
    },
    updateTemplateAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/templates.ts#updateWorkflowTemplate',
    },
    deleteTemplateAction: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/templates.ts#deleteWorkflowTemplate',
    },
  },
  'src/actions/item-detail.ts': {
    getItemDetailFastAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/detail.ts#loadItemDetailDynamic',
    },
  },
  'src/actions/project.ts': {
    addItem: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#createItem',
    },
    createItemInline: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#createItem',
    },
    saveItem: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#editItem',
    },
    changeArchive: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#archiveItem,restoreItem',
    },
    getItemDetailAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/detail.ts#loadItemDetailPayload',
    },
    saveItemInlineAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#editItem',
    },
    searchParentCandidatesAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/hierarchy.ts#listParentCandidates',
    },
    createChildItemAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#createItem',
    },
    changeArchiveInlineAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#archiveItem,restoreItem',
    },
    updateBoardStatus: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#editItem',
    },
    manageProjectStatus: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget:
        'src/server/work-items/settings.ts#saveStatus,reorderStatus,reorderStatuses,setStatusEnabled,setDefaultStatus',
    },
    changeSettings: {
      authTier: 'project-admin',
      archivedPolicy: 'reject',
      domainTarget:
        'src/server/work-items/settings.ts#saveIteration,setIterationArchived,saveStatus,reorderStatus,setStatusEnabled,setDefaultStatus;src/server/accounts/admin.ts#addProjectMember,setProjectMembership',
    },
  },
  'src/actions/table.ts': {
    tableMutation: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#editItem,archiveItem,restoreItem,moveItems,bulkUpdateItems',
    },
  },
  'src/actions/timeline.ts': {
    updateTimelineScheduleAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#editItem',
    },
  },
  'src/actions/work-item-links.ts': {
    searchLinkCandidatesAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/links.ts#listLinkCandidates',
    },
    createWorkItemLinkAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/links.ts#createWorkItemLink',
    },
    deleteWorkItemLinkAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/links.ts#deleteWorkItemLink',
    },
  },
  'src/actions/workload.ts': {
    saveCapacityConfigAction: {
      authTier: 'project-or-workspace-admin',
      archivedPolicy: 'n/a',
      domainTarget: 'src/server/reporting/capacity.ts#saveCapacityConfig',
    },
    getWorkloadItemDetailAction: {
      authTier: 'project-read',
      archivedPolicy: 'allow',
      domainTarget: 'src/server/work-items/detail.ts#loadItemDetailPayload',
    },
    saveWorkloadItemAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#editItem',
    },
    changeWorkloadItemArchiveAction: {
      authTier: 'project-write',
      archivedPolicy: 'reject',
      domainTarget: 'src/server/work-items/commands.ts#archiveItem,restoreItem',
    },
  },
};
