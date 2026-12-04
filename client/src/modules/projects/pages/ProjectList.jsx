import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { setPageTitle } from '../../../app/store/uiSlice';
import { Plus, FolderKanban, Columns, LayoutList } from 'lucide-react';
import RefreshCwIcon from '../../../components/ui/RefreshCwIcon';
import {
  useGetProjectsQuery,
  useGetProjectStatsQuery,
  useDeleteProjectMutation,
  useChangeProjectStageMutation,
} from '../../../services/projectApi';
import ProjectTable from '../components/ProjectTable';
import ProjectKanbanBoard from '../components/ProjectKanbanBoard';
import ProjectFilters from '../components/ProjectFilters';
import ProjectForm from '../components/ProjectForm';
import Button from '../../../components/ui/Button';
import Modal from '../../../components/ui/Modal';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import ReasonModal from '../../../components/ui/ReasonModal';
import { StatCardSkeleton } from '../../../components/ui/Skeleton';
import { LEAD_BRANDS, PROJECT_STAGES, STAGE_PROGRESS } from '../../../constants';

const BRAND_LABELS = LEAD_BRANDS.reduce((acc, b) => ({ ...acc, [b.value]: b.label }), {});
import toast from 'react-hot-toast';

export default function ProjectList() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const user = useSelector((state) => state.auth.user);
  const [queryParams, setQueryParams] = useState({});
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [pendingStage, setPendingStage] = useState(null);
  const [viewMode, setViewMode] = useState('table');
  const [activeBrand, setActiveBrand] = useState('');

  useEffect(() => { dispatch(setPageTitle('Projects')); }, [dispatch]);

  const { data, isLoading, error, refetch: refetchProjects, isFetching: isFetchingProjects } = useGetProjectsQuery(queryParams);
  const { data: statsData, isLoading: statsLoading, refetch: refetchStats } = useGetProjectStatsQuery();
  const [deleteProject] = useDeleteProjectMutation();
  const [changeStage] = useChangeProjectStageMutation();

  const projects = data?.data || [];
  const pagination = data?.pagination;
  const stats = statsData?.data || {};

  const handleBrandChange = useCallback((brand) => {
    setActiveBrand(brand);
    setQueryParams((prev) => {
      const next = { ...prev, page: 1 };
      if (brand) next.brand = brand;
      else delete next.brand;
      return next;
    });
  }, []);

  const handleFilterChange = useCallback((filters) => {
    setQueryParams((prev) => ({ ...prev, ...filters, page: 1 }));
  }, []);

  const canCreate = user && ['super_admin', 'admin', 'team_lead'].includes(user.role);
  const canEdit = user && ['super_admin', 'admin', 'team_lead'].includes(user.role);
  const canDelete = user && ['super_admin', 'admin'].includes(user.role);

  const handleRowClick = useCallback((project) => navigate(`/projects/${project._id}`), [navigate]);
  const handleEdit = useCallback((project) => navigate(`/projects/${project._id}`), [navigate]);
  const handleDelete = useCallback((project) => setDeleteTarget(project), []);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    try {
      await deleteProject(deleteTarget._id).unwrap();
      toast.success('Project deleted');
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err?.data?.message || 'Failed to delete project');
    }
  }, [deleteTarget, deleteProject]);

  const applyStage = useCallback(async (projectId, stage, reason) => {
    try {
      await changeStage({ id: projectId, stage, ...(reason ? { reason } : {}) }).unwrap();
      toast.success('Project stage updated');
      setPendingStage(null);
    } catch (err) {
      toast.error(err?.data?.message || 'Failed to update project stage');
      throw err;
    }
  }, [changeStage]);

  const handleStageChange = useCallback((project, stage) => {
    if (!project.stage) {
      toast.error('This legacy project needs SOP migration before changing stage');
      return;
    }
    if (stage === 'delivered') {
      const qcPassed = project.qcChecklist?.status === 'passed';
      const note = project.closingNote;
      const noteSaved = note?.deliveredWhat?.trim() && note?.deliveredWhen && note?.writtenBy && note?.writtenAt;
      const pending = (project.deliverables || []).filter((item) => item.status !== 'delivered');
      if (!qcPassed || !noteSaved || pending.length > 0) {
        toast.error('Admin QC, Closing Note and all deliverables are required before delivery');
        return;
      }
    }
    if (STAGE_PROGRESS[stage] < STAGE_PROGRESS[project.stage]) {
      setPendingStage({ projectId: project._id, stage });
      return;
    }
    applyStage(project._id, stage).catch(() => {});
  }, [applyStage]);

  const statsConfig = [
    { key: 'total', label: 'Total', color: 'text-zinc-600' },
    { key: 'brief', label: 'Brief', color: 'text-zinc-600' },
    { key: 'planning', label: 'Planning', color: 'text-purple-600' },
    { key: 'execution', label: 'Execution', color: 'text-green-700' },
    { key: 'review', label: 'Review', color: 'text-yellow-600' },
    { key: 'delivered', label: 'Delivered', color: 'text-blue-600' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center justify-between sm:justify-start gap-3 w-full sm:w-auto">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary-50 rounded-xl flex items-center justify-center shrink-0">
              <FolderKanban className="w-5 h-5 text-primary-900" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-primary-900">Projects</h1>
              <p className="text-sm text-zinc-500">
                {stats.total > 0 ? `${stats.total} project${stats.total > 1 ? 's' : ''} total` : 'Manage your projects'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:ml-2">
            <button onClick={() => { refetchProjects(); refetchStats(); }}
              disabled={isFetchingProjects}
              className="p-2 rounded-lg text-zinc-400 hover:text-primary-900 hover:bg-zinc-100 transition-colors disabled:opacity-50 cursor-pointer"
              title="Refresh projects"
            >
              <RefreshCwIcon className={`w-4 h-4 ${isFetchingProjects ? 'animate-spin' : ''}`} />
            </button>
            <div className="flex items-center bg-zinc-100 rounded-lg p-0.5">
              <button onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${viewMode === 'table' ? 'bg-white shadow-sm text-primary-900' : 'text-zinc-400 hover:text-zinc-600'}`}
                title="Table view"><LayoutList className="w-4 h-4" /></button>
              <button onClick={() => setViewMode('kanban')}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${viewMode === 'kanban' ? 'bg-white shadow-sm text-primary-900' : 'text-zinc-400 hover:text-zinc-600'}`}
                title="Kanban view"><Columns className="w-4 h-4" /></button>
            </div>
          </div>
        </div>

        {canCreate && (
          <Button onClick={() => setShowCreateModal(true)} className="w-full sm:w-auto justify-center">
            <Plus className="w-4 h-4 mr-1.5" /> New Project
          </Button>
        )}
      </div>

      {statsLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => <StatCardSkeleton key={i} />)}
        </div>
      ) : stats.total > 0 && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {statsConfig.map(({ key, label, color }) => (
              <div key={key} className="bg-white rounded-xl border border-zinc-200 px-4 py-3">
                <p className="text-2xl font-bold text-primary-900">{stats[key] || 0}</p>
                <p className={`text-xs font-medium ${color}`}>{label}</p>
              </div>
            ))}
          </div>

          {stats.byBrand && Object.keys(stats.byBrand).length > 0 && (
            <div className="bg-white rounded-xl border border-zinc-200 p-4">
              <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-3">By Venture</p>
              <div className="flex flex-wrap gap-2">
                {Object.entries(stats.byBrand).map(([brand, count]) => (
                  <div key={brand} className="flex items-center gap-2 px-3 py-1.5 bg-zinc-50 rounded-lg border border-zinc-100">
                    <span className="text-sm font-medium text-zinc-700">{BRAND_LABELS[brand] || brand}</span>
                    <span className="text-sm font-bold text-primary-900">{count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="flex flex-wrap gap-1.5">
        <button
          onClick={() => handleBrandChange('')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
            !activeBrand
              ? 'bg-primary-900 text-white shadow-sm'
              : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
          }`}
        >
          All
        </button>
        {LEAD_BRANDS.map((b) => (
          <button
            key={b.value}
            onClick={() => handleBrandChange(b.value)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
              activeBrand === b.value
                ? 'bg-primary-900 text-white shadow-sm'
                : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
            }`}
          >
            {b.label}
          </button>
        ))}
      </div>

      <ProjectFilters onFilterChange={handleFilterChange} />

      {viewMode === 'kanban' ? (
        <ProjectKanbanBoard
          projects={projects}
          loading={isLoading}
          onProjectClick={handleRowClick}
          onStageChange={handleStageChange}
        />
      ) : (
        <>
          <ProjectTable
            projects={projects} loading={isLoading} error={error}
            onRowClick={handleRowClick} canEdit={canEdit} canDelete={canDelete}
            onEdit={handleEdit} onDelete={handleDelete}
          />
          {pagination && pagination.pages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button disabled={!pagination.hasPrevPage}
                onClick={() => setQueryParams((p) => ({ ...p, page: pagination.page - 1 }))}
                className="px-3 py-1.5 text-sm rounded-lg border border-zinc-200 disabled:opacity-40 hover:bg-zinc-50">Previous</button>
              <span className="text-sm text-zinc-500">Page {pagination.page} of {pagination.pages}</span>
              <button disabled={!pagination.hasNextPage}
                onClick={() => setQueryParams((p) => ({ ...p, page: pagination.page + 1 }))}
                className="px-3 py-1.5 text-sm rounded-lg border border-zinc-200 disabled:opacity-40 hover:bg-zinc-50">Next</button>
            </div>
          )}
        </>
      )}

      <Modal open={showCreateModal} onClose={() => setShowCreateModal(false)} title="New Project">
        <ProjectForm onSuccess={() => setShowCreateModal(false)} onCancel={() => setShowCreateModal(false)} />
      </Modal>

      <ReasonModal
        open={!!pendingStage}
        onClose={() => setPendingStage(null)}
        title={`Reason for moving back to ${PROJECT_STAGES.find((stage) => stage.value === pendingStage?.stage)?.label || ''}`}
        description="Moving a project backward clears QC and the Closing Note. The reason is saved in history."
        confirmLabel="Move Back"
        onConfirm={(reason) => applyStage(pendingStage.projectId, pendingStage.stage, reason)}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Delete Project?"
        message={deleteTarget ? `Delete project "${deleteTarget.title}"? This cannot be undone.` : ''}
      />
    </div>
  );
}
