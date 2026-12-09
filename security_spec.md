# Firestore Security Specification — kadroon-behira

## 1. Roles & Authentication
- Primary Verified Developer / Admin: authenticated Firebase user with verified email `ossamahassan2027@gmail.com` or an existing marker in `admins/{uid}`.
- Authenticated Operator / Owner: authenticated Firebase user (`request.auth != null`) owning their synced workspace documents (`ownerUid == request.auth.uid`) or assigned `role == 'branch'` in `users/{uid}`.
- Unauthenticated Requests: denied for all data collections. Connectivity probe `test/connection` allows `get` for signed-in users (`testConnection()` gracefully handles offline vs unauthenticated responses without crashing boot).

## 2. Collections & Rules
1. **Default Deny**: `match /{document=**} { allow read, write: if false; }` at root.
2. **`branches/{branchId}`**:
   - Required fields: `branchKey`, `displayName`, `username`, `password`, `editionType`, `holderName`, `activeDevices`, `revokedDeviceIds`, `ownerUid`, `updatedBy`, `updatedAt`.
   - `read`, `delete`: `isVerifiedAdmin() || (isSignedIn() && resource.data.ownerUid == request.auth.uid)`.
   - `create`: validates `isValidId(branchId)`, `isValidBranch(request.resource.data)`, and admin or `request.resource.data.ownerUid == request.auth.uid`.
   - `update`: validates `isValidBranch(request.resource.data)`, keeps `branchKey` immutable, keeps `ownerUid` immutable for non-admins.
   - `updatedAt == request.time`.
3. **`generatedBuilds/{buildId}`**:
   - Stores generated edition records.
   - `read`, `delete`: admin or `ownerUid == request.auth.uid`.
   - `create`, `update`: schema-validated (`hasAll`, `hasOnly`, string length bounds, `updatedAt == request.time`), admin or owner.
4. **`appData/{collectionKey}`**:
   - Stores synchronized app collections (`cases`, `staff`, `schedules`, `caseSchedules`, `events`, `directives`, `reportArchive`, etc.).
   - `read`, `delete`: admin or `ownerUid == request.auth.uid`.
   - `create`, `update`: validates `collectionName`, `payloadJson.size() <= 900000`, `itemCount is int`, `revisionMs is int`, `ownerUid`, `updatedAt == request.time`.
5. **`users/{uid}` & `admins/{uid}`**:
   - Self-registration of `users/{uid}` is strictly restricted to `role == 'branch'` (never `'developer'` or `'central'`). Role promotion requires verified admin.
   - `admins/{uid}` writes require verified admin.
