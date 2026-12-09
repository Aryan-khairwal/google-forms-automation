import React, { useState } from "react";
import { createPortal } from "react-dom";
import { GripVertical } from "lucide-react";
import { DndContext, DragOverlay, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { maxProjects } from "../../config/dayPlan.json";

const projectPane = "[data-project-scroll-pane]";
const projectAutoScroll = { canScroll: (element) => element.matches(projectPane) };

function detectProjectPosition(args) {
  const pointer = args.pointerCoordinates;
  const pane = args.droppableContainers[0]?.node.current?.closest(projectPane)?.getBoundingClientRect();
  if (pointer && pane && (pointer.x < pane.left || pointer.x > pane.right || pointer.y < pane.top || pointer.y > pane.bottom)) return [];
  return closestCenter(args);
}

function ProjectCard({ id, index, project, disabled, onKeyboardMove, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const handleKeyDown = (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const button = event.currentTarget;
    if (onKeyboardMove(index, index + (event.key === "ArrowUp" ? -1 : 1))) {
      requestAnimationFrame(() => button.focus());
    }
  };
  const handle = !disabled && (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label={`Reorder Project ${index + 1}${project.name ? `, ${project.name}` : ""}`}
      aria-keyshortcuts="ArrowUp ArrowDown"
      onKeyDown={handleKeyDown}
      title="Drag to reorder, or use Up and Down arrow keys"
      className="inline-flex h-8 w-8 shrink-0 touch-none cursor-grab items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:cursor-grabbing"
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  );

  return children(project, index, {
    ref: setNodeRef,
    style: {
      transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined,
      transition,
      opacity: isDragging ? 0.5 : undefined
    }
  }, handle);
}

export default function ProjectOrder({ projects, onReorder, disabled = false, children }) {
  // These keys travel with the cards without adding identifiers to saved form data.
  const [keys, setKeys] = useState(() => Array.from({ length: maxProjects }, (_, index) => `project-${index}`));
  const [drag, setDrag] = useState(null);
  const [keyboardAnnouncement, setKeyboardAnnouncement] = useState("");
  const items = projects.map((_, index) => keys[index] ?? `project-${index}`);
  const canReorder = !disabled && projects.length > 1 && projects.length <= maxProjects;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const getPosition = (id) => items.indexOf(id) + 1;
  const getName = (id) => projects[getPosition(id) - 1]?.name || `Project ${getPosition(id)}`;
  const moveProject = (from, to) => {
    if (!canReorder || from < 0 || to < 0 || to >= projects.length || from === to) return false;
    setKeys((current) => arrayMove(current, from, to));
    onReorder(arrayMove(projects, from, to));
    return true;
  };
  const moveFromKeyboard = (from, to) => {
    if (!moveProject(from, to)) return false;
    setKeyboardAnnouncement(`Moved ${getName(items[from])} to position ${to + 1}.`);
    return true;
  };
  const finishDrag = ({ active, over }) => {
    setDrag(null);
    if (over && drag?.projects === projects) moveProject(items.indexOf(active.id), items.indexOf(over.id));
  };

  return (
    <DndContext
      sensors={sensors}
      autoScroll={projectAutoScroll}
      collisionDetection={detectProjectPosition}
      onDragStart={({ active }) => setDrag({ id: active.id, projects })}
      onDragCancel={() => setDrag(null)}
      onDragEnd={finishDrag}
      accessibility={{
        screenReaderInstructions: { draggable: "Use the Up and Down arrow keys to move this project." },
        announcements: {
          onDragStart: ({ active }) => `Picked up ${getName(active.id)}.`,
          onDragOver: ({ active, over }) => over && `${getName(active.id)} is over position ${getPosition(over.id)}.`,
          onDragEnd: ({ active, over }) => canReorder && over && active.id !== over.id && drag?.projects === projects
            ? `Moved ${getName(active.id)} to position ${getPosition(over.id)}.`
            : "Project order unchanged.",
          onDragCancel: () => "Project reorder cancelled."
        }
      }}
    >
      <SortableContext items={items} strategy={verticalListSortingStrategy}>
        {projects.map((project, index) => (
          <ProjectCard key={items[index]} id={items[index]} index={index} project={project} disabled={!canReorder} onKeyboardMove={moveFromKeyboard}>
            {children}
          </ProjectCard>
        ))}
      </SortableContext>
      <span role="status" className="sr-only">{keyboardAnnouncement}</span>
      {createPortal(
        <DragOverlay dropAnimation={null}>
          {drag?.projects === projects && (
            <div aria-hidden="true" className="flex items-center gap-2 rounded-xl border border-brand-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-lg">
              <GripVertical className="h-4 w-4 text-brand-600" />
              {getName(drag.id)}
            </div>
          )}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  );
}
