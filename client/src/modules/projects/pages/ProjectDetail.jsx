import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { setPageTitle } from '../../../app/store/uiSlice';
import {
  ArrowLeft,
  Edit2,
  Trash2,
  Building2,
  Calendar,
  Users,
  DollarSign,
  Tag,
  AlertTriangle,
  CheckCircle2,
  Briefcase,
  FolderKanban,
} from 'lucide-react';
import { BRANDS } from '../../../constants';
import {
  useGetProjectByIdQuery,
  useDeleteProjectMutation,
  useUpdateProjectMutation,
  useUpdateProjectMilestonesMutation,
  useGetProjectActivitiesQuery,
} from '../../../services/projectApi';
import {
  useGetTasksQuery,
  useCreateTaskMutation,
  useUpdateTaskMutation,
  useDeleteTaskMutation,
} from '../../../services/taskApi';
import { useGetUsersQuery } from '../../../services/userApi';
import useSocketEntity from '../../../hooks/useSocketEntity';
import TaskForm from '../components/TaskForm';
import ProjectPriorityBadge from '../components/ProjectPriorityBadge';
import ProjectStageBar from '../components/ProjectStageBar';
import ProjectForm from '../components/ProjectForm';
import ProjectMilestones from '../components/ProjectMilestones';
import ProjectTasks from '../components/ProjectTasks';
import ProjectDeliverablesTracker from '../components/ProjectDeliverablesTracker';
import ProjectActivityLog from '../components/ProjectActivityLog';
import ProjectMessageFeed from '../components/ProjectMessageFeed';
import Button from '../../../components/ui/Button';
import Modal from '../../../components/ui/Modal';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import EmptyState from '../../../components/ui/EmptyState';
import { DetailSkeleton } from '../../../components/ui/Skeleton';
import toast from 'react-hot-toast';
import { formatDate } from '../../../utils/formatters';

const formatCurrency = (amount, currency = 'INR') => {
  if (!amount || amount <= 0) return null;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
};

const BRAND_LABELS = BRANDS.reduce((acc, b) => ({ ...acc, [b.value]: b.label }), {});

export default function ProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const user = useSelector((state) => state.auth.user);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteTaskId, setDeleteTaskId] = useState(null);
  const [showTaskModal, setShowTaskModal] = useState(false);

  const { data: projectData, isLoading, error, refetch: refetchProject } = useGetProjectByIdQuery(id);
  const [deleteProject, { isLoading: isDeleting }] = useDeleteProjectMutation();
  const [updateProject, { isLoading: isUpdating }] = useUpdateProjectMutation();
  const [updateProjectMilestones] = useUpdateProjectMilestonesMutation();
  const { data: activitiesData, isLoading: activitiesLoading } = useGetProjectActivitiesQuery(id, { skip: !id });
  const { data: tasksData, refetch: refetchTasks } = useGetTasksQuery({ project: id, limit: 100 }, { skip: !id });
  const { data: usersData } = useGetUsersQuery({ limit: 100 });
  const [createTask] = useCreateTaskMutation();
  const [updateTask] = useUpdateTaskMutation();
  const [deleteTask] = useDeleteTaskMutation();

  useSocketEntity('project', id, {
    onUpdate: (data) => {
      const action = data?.action;
      if (action === 'project_updated') {
        refetchProject();
      } else if (action === 'task_added' || action === 'task_updated' || action === 'task_deleted') {
        refetchTasks();
      } else if (action === 'comment_added' || action === 'comment_removed') {
        refetchTasks();
      }
    },
  });

  const project = projectData?.data?.project;
  const activities = activitiesData?.data || [];
  const projectTasks = tasksData?.data || [];
  const users = usersData?.data?.users || usersData?.data || [];

  useEffect(() => {
    if (project) {
      dispatch(setPageTitle(project.title));
    }
  }, [project, dispatch]);

  const isProjectMember = Boolean(user) && (
    ['super_admin', 'admin'].includes(user.role)
    || String(project?.ownerId?._id || project?.ownerId) === String(user._id)
    || (project?.teamMembers || []).some((member) => String(member.user?._id || member.user) === String(user._id))
  );
  const canManage = user && (
    ['super_admin', 'admin'].includes(user.role)
    || (user.role === 'team_lead' && isProjectMember)
  );
  const canQC = user && ['super_admin', 'admin'].includes(user.role);
  const canDelete = user && ['super_admin', 'admin'].includes(user.role);
  const canEditTasks = user
    && ['super_admin', 'admin', 'team_lead', 'employee'].includes(user.role)
    && isProjectMember;

  const handleDelete = () => setShowDeleteConfirm(true);

  const confirmDelete = useCallback(async () => {
    try {
      await deleteProject(id).unwrap();
      toast.success('Project deleted successfully');
      navigate('/projects');
    } catch (err) {
      toast.error(err?.data?.message || 'Failed to delete project');
    }
  }, [id, deleteProject, navigate]);

  const handleMilestonesUpdate = useCallback(
    async (milestones, reason) => {
      try {
        await updateProjectMilestones({ id, milestones, reason }).unwrap();
        toast.success('Milestones updated');
      } catch (err) {
        toast.error(err?.data?.message || 'Failed to update milestones');
        throw err;
      }
    },
    [id, updateProjectMilestones],
  );

  const handleUpdateDeliverablesAndProduction = useCallback(
    async (patchData) => {
      try {
        await updateProject({ id, ...patchData }).unwrap();
        refetchProject();
      } catch (err) {
        toast.error(err?.data?.message || 'Failed to update production data');
        throw err;
      }
    },
    [id, updateProject, refetchProject],
  );

  const handleAddTask = useCallback(async (data) => {
    try {
      await createTask({ project: id, ...data }).unwrap();
      toast.success('Task added');
      setShowTaskModal(false);
    } catch (err) {
      toast.error(err?.data?.message || 'Failed to add task');
    }
  }, [id, createTask]);

  const handleUpdateTask = useCallback(async (taskId, data) => {
    try {
      await updateTask({ id: taskId, ...data }).unwrap();
      return true;
    } catch (err) {
      toast.error(err?.data?.message || 'Failed to update task');
      return false;
    }
  }, [updateTask]);

  const handleDeleteTask = useCallback((taskId) => setDeleteTaskId(taskId), []);

  const confirmDeleteTask = useCallback(async () => {
    if (!deleteTaskId) return;
    try {
      await deleteTask(deleteTaskId).unwrap();
      toast.success('Task removed');
      setDeleteTaskId(null);
    } catch (err) {
      toast.error(err?.data?.message || 'Failed to remove task');
    }
  }, [deleteTaskId, deleteTask]);

  if (isLoading) {
    return <DetailSkeleton />;
  }

  if (error || !project) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="Project not found"
        description="The project you're looking for doesn't exist or has been removed."
        action={
          <Button variant="secondary" onClick={() => navigate('/projects')}>
            Back to Projects
          </Button>
        }
      />
    );
  }

  const budgetFormatted = formatCurrency(project.budget, project.currency);

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate('/projects')}
          className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-primary-900 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Projects
        </button>
        <div className="flex items-center gap-2">
          {canManage && (
            <Button variant="secondary" size="sm" onClick={() => setShowEditModal(true)}>
              <Edit2 className="w-3.5 h-3.5" />
              Edit
            </Button>
          )}
          {canDelete && (
            <Button variant="danger" size="sm" onClick={handleDelete} loading={isDeleting}>
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </Button>
          )}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 p-6">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-xl font-bold text-primary-900">{project.title}</h1>
            <div className="flex items-center gap-3 mt-2">
              {project.projectCode && (
                <span className="font-mono text-xs font-semibold text-primary-900 bg-primary-50 border border-primary-100 px-2 py-0.5 rounded">
                  {project.projectCode}
                </span>
              )}
              <ProjectPriorityBadge priority={project.priority} />
            </div>
          </div>
        </div>
        {project.description && (
          <p className="mt-4 text-sm text-zinc-600 leading-relaxed max-w-2xl">
            {project.description}
          </p>
        )}
        {project.tags?.length > 0 && (
          <div className="flex items-center gap-2 mt-4">
            <Tag className="w-4 h-4 text-zinc-400" />
            <div className="flex gap-1.5">
              {project.tags.map((tag) => (
                <span
                  key={tag}
                  className="text-xs text-zinc-500 bg-zinc-100 px-2 py-0.5 rounded"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <ProjectStageBar project={project} canManage={canManage} canQC={canQC} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {project.client && (
          <div className="bg-white rounded-xl border border-zinc-200 p-4">
            <div className="flex items-center gap-2 text-zinc-400 mb-1">
              <Building2 className="w-4 h-4" />
              <span className="text-xs font-medium uppercase tracking-wider">Client</span>
            </div>
            <p className="text-sm font-medium text-primary-900">{project.client.companyName}</p>
            {project.client.contactPerson && (
              <p className="text-xs text-zinc-500 mt-0.5">{project.client.contactPerson}</p>
            )}
            {project.client.email && (
              <p className="text-xs text-zinc-500">{project.client.email}</p>
            )}
          </div>
        )}

        {project.client?.brand && (
          <div className="bg-white rounded-xl border border-zinc-200 p-4">
            <div className="flex items-center gap-2 text-zinc-400 mb-1">
              <Briefcase className="w-4 h-4" />
              <span className="text-xs font-medium uppercase tracking-wider">Venture</span>
            </div>
            <p className="text-sm font-medium text-primary-900">
              {BRAND_LABELS[project.client.brand] || project.client.brand}
            </p>
          </div>
        )}

        <div className="bg-white rounded-xl border border-zinc-200 p-4">
          <div className="flex items-center gap-2 text-zinc-400 mb-1">
            <DollarSign className="w-4 h-4" />
            <span className="text-xs font-medium uppercase tracking-wider">Budget</span>
          </div>
          <p className="text-sm font-medium text-primary-900">
            {budgetFormatted || <span className="text-zinc-300">&mdash;</span>}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-zinc-200 p-4">
          <div className="flex items-center gap-2 text-zinc-400 mb-1">
            <Calendar className="w-4 h-4" />
            <span className="text-xs font-medium uppercase tracking-wider">Timeline</span>
          </div>
          <p className="text-sm font-medium text-primary-900">
            {project.startDate ? formatDate(project.startDate) : '—'}
            {(project.startDate || project.deadline) && ' → '}
            {project.deadline ? formatDate(project.deadline) : '—'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-zinc-200 p-4">
          <div className="flex items-center gap-2 text-zinc-400 mb-1">
            <CheckCircle2 className="w-4 h-4" />
            <span className="text-xs font-medium uppercase tracking-wider">Completed</span>
          </div>
          <p className="text-sm font-medium text-primary-900">
            {project.completedAt ? formatDate(project.completedAt) : <span className="text-zinc-300">&mdash;</span>}
          </p>
        </div>
      </div>

      {project.teamMembers?.length > 0 && (
        <div className="bg-white rounded-xl border border-zinc-200 p-6">
          <div className="flex items-center gap-2 mb-4">
            <Users className="w-4 h-4 text-zinc-400" />
            <h3 className="text-sm font-semibold text-primary-900">Team Members</h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {project.teamMembers.map((member, idx) => (
              <div
                key={idx}
                className="flex items-center gap-2 px-3 py-1.5 bg-zinc-50 rounded-lg text-sm"
              >
                <div className="w-6 h-6 bg-primary-100 rounded-full flex items-center justify-center">
                  <span className="text-xs font-medium text-primary-900">
                    {member.name?.charAt(0) || '?'}
                  </span>
                </div>
                <span className="text-zinc-700">{member.name || member.user?.name || 'Unknown'}</span>
                <span className="text-xs text-zinc-400 capitalize">{member.role || 'member'}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <ProjectDeliverablesTracker
        project={project}
        onUpdate={handleUpdateDeliverablesAndProduction}
        canManage={canManage}
      />

      <ProjectMilestones
        milestones={project.milestones || []}
        onUpdate={handleMilestonesUpdate}
        canManage={canEditTasks}
        canDelete={canDelete}
      />

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-primary-900">Tasks ({projectTasks.length})</h3>
        <button
          type="button"
          onClick={() => navigate(`/tasks?project=${id}`)}
          className="flex items-center gap-1.5 text-xs font-semibold text-primary-900 hover:text-primary-750 px-2.5 py-1 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 transition-colors cursor-pointer shadow-2xs"
          title="Open project tasks in full Operations Hub"
        >
          <FolderKanban className="w-3.5 h-3.5 text-zinc-500" />
          <span>Open in Tasks Hub</span>
        </button>
      </div>
      <ProjectTasks
        tasks={projectTasks}
        milestones={project.milestones || []}
        users={users}
        canManage={canEditTasks}
        canDelete={canDelete}
        onUpdate={handleUpdateTask}
        onDelete={handleDeleteTask}
        onAddClick={() => setShowTaskModal(true)}
      />

      <Modal open={showTaskModal} onClose={() => setShowTaskModal(false)} title="Add Task" size="lg">
        <TaskForm
          projects={[project]}
          users={users}
          defaultProject={project._id}
          onSubmit={handleAddTask}
          onCancel={() => setShowTaskModal(false)}
        />
      </Modal>

      <ProjectMessageFeed projectId={id} />

      <Modal open={showEditModal} onClose={() => setShowEditModal(false)} title="Edit Project">
        <ProjectForm
          project={project}
          onSuccess={() => setShowEditModal(false)}
          onCancel={() => setShowEditModal(false)}
        />
      </Modal>

      <ConfirmDialog
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={confirmDelete}
        title="Delete Project?"
        message="Delete this project? This action cannot be undone."
      />

      <ConfirmDialog
        open={!!deleteTaskId}
        onClose={() => setDeleteTaskId(null)}
        onConfirm={confirmDeleteTask}
        title="Remove Task?"
        message="Remove this task?"
        confirmLabel="Remove"
      />
    </div>
  );
}
