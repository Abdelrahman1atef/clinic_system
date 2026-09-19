# Project Rules & Coding Standards

## 1. General Principles
- **Modularity:** Follow the module structure defined in the MVP spec. Each module must encapsulate its own logic.
- **Single Source of Truth:** Do not duplicate business logic. Shared logic belongs in `src/shared/`.
- **Error Handling:** Use standardized error classes and centralized error handling middleware.
- **Type Safety:** Use JSDoc or TypeScript (if adopted later) to define types and interfaces. Currently using Joi/Zod for runtime validation.

## 2. Backend Rules (Node.js + Express)
- **Controller-Service-Repository Pattern:**
  - **Controllers** handle HTTP requests, responses, and invoke services. No business logic here.
  - **Services** contain core business logic and workflows.
  - **Repositories** handle database queries.
- **Validation:** All incoming requests must be validated before reaching the controller.
- **Database:** Use Prisma/Knex for database interactions. Avoid raw SQL strings unless necessary for complex performance reasons.
- **RESTful API:** Follow REST principles. Return correct HTTP status codes.

## 3. Frontend Rules (React)
- **Component Structure:** Keep components small and focused.
- **State Management:** Use Context API or Zustand for global state. Use local state for component-specific data.
- **Hooks:** Extract reusable logic into custom hooks.
- **Styling:** Use Tailwind CSS or modular CSS. Keep styles consistent.

## 4. Git & Commits
- **Conventional Commits:** Use `feat:`, `fix:`, `chore:`, `docs:`, `refactor:` prefixes.
- **Small Commits:** Commit often with descriptive messages.
- **Branching:** Use feature branches (`feature/xxx`), bugfix branches (`bugfix/xxx`). No direct commits to `main` unless it's initial setup.

## 5. Agent Constraints
- Always refer back to `phases.md` before starting a new task.
- Check off items in `phases.md` upon completion.
- When generating schemas, refer to the Database Design Overview in the MVP spec.
