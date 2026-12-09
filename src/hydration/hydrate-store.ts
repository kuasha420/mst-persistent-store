import {
  applySnapshot,
  escapeJsonPath,
  getChildType,
  getSnapshot,
  IAnyModelType,
  IAnyType,
  Instance,
  isArrayType,
  isFrozenType,
  isLateType,
  isMapType,
  isModelType,
  isOptionalType,
  isReferenceType,
  isRefinementType,
  isStateTreeNode,
  isUnionType,
  SnapshotIn,
  tryResolve,
  unescapeJsonPath,
} from 'mobx-state-tree';

export interface HydrateStoreOptions {
  partialHydration?: boolean;
}

export interface HydrateStoreResult {
  status: 'full' | 'partial';
  recoveredPaths: string[];
}

interface TypeWithSubTypes extends IAnyType {
  getSubTypes?: () => IAnyType | IAnyType[] | null;
}

interface SanitizeContext {
  recoveredPaths: string[];
  childTypeCache: WeakMap<IAnyType, IAnyType>;
  hasReferences: boolean;
}

const DROP_ITEM = Symbol('DROP_ITEM');
const NO_DEFAULT = Symbol('NO_DEFAULT');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

const isTypeValid = (type: IAnyType, value: unknown): boolean =>
  type.validate(value, [{ path: '', type }]).length === 0;

const unwrapLateType = (type: IAnyType): IAnyType => {
  let current = type;
  while (isLateType(current)) {
    const resolved = (current as TypeWithSubTypes).getSubTypes?.();
    if (!resolved || Array.isArray(resolved)) {
      break;
    }
    current = resolved;
  }
  return current;
};

const createDefaultValue = (type: IAnyType): unknown => {
  try {
    const created = type.create();
    return isStateTreeNode(created) ? getSnapshot(created) : created;
  } catch {
    return NO_DEFAULT;
  }
};

const getCollectionChildType = (
  type: IAnyType,
  kind: 'array' | 'map',
  cache: WeakMap<IAnyType, IAnyType>
): IAnyType => {
  const cached = cache.get(type);
  if (cached) {
    return cached;
  }
  const emptyInstance = kind === 'array' ? type.create([]) : type.create({});
  const childType = getChildType(emptyInstance);
  cache.set(type, childType);
  return childType;
};

const hasReferenceBranch = (type: IAnyType, visited = new Set<IAnyType>()): boolean => {
  const unwrapped = unwrapLateType(type);
  if (visited.has(unwrapped)) {
    return false;
  }
  visited.add(unwrapped);
  if (isReferenceType(unwrapped)) {
    return true;
  }
  if (isUnionType(unwrapped) || isOptionalType(unwrapped)) {
    const subTypes = (unwrapped as TypeWithSubTypes).getSubTypes?.();
    if (Array.isArray(subTypes)) {
      return subTypes.some((branch) => hasReferenceBranch(branch, visited));
    }
    if (subTypes) {
      return hasReferenceBranch(subTypes, visited);
    }
  }
  return false;
};

const sanitizeUnion = (
  ctx: SanitizeContext,
  type: IAnyType,
  value: unknown,
  fallback: unknown,
  hasFallback: boolean,
  path: string
): unknown => {
  if (!ctx.hasReferences && hasReferenceBranch(type)) {
    ctx.hasReferences = true;
  }

  if (isTypeValid(type, value)) {
    return value;
  }

  const branches = (type as TypeWithSubTypes).getSubTypes?.();
  if (Array.isArray(branches) && (isPlainObject(value) || Array.isArray(value))) {
    for (const branch of branches) {
      const branchCtx: SanitizeContext = {
        recoveredPaths: [],
        childTypeCache: ctx.childTypeCache,
        hasReferences: ctx.hasReferences,
      };
      const candidate = sanitizeValue(branchCtx, branch, value, undefined, false, path);
      if (candidate !== DROP_ITEM && isTypeValid(type, candidate)) {
        ctx.recoveredPaths.push(...branchCtx.recoveredPaths);
        ctx.hasReferences = branchCtx.hasReferences;
        return candidate;
      }
    }
  }

  ctx.recoveredPaths.push(path || '/');
  return hasFallback ? fallback : DROP_ITEM;
};

const sanitizeModel = (
  ctx: SanitizeContext,
  type: IAnyModelType,
  value: unknown,
  fallback: unknown,
  hasFallback: boolean,
  path: string
): unknown => {
  if (!isPlainObject(value)) {
    ctx.recoveredPaths.push(path || '/');
    return hasFallback ? fallback : DROP_ITEM;
  }

  const fallbackObj = isPlainObject(fallback) ? fallback : undefined;
  const result: Record<string, unknown> = {};
  const properties = type.properties as Record<string, IAnyType>;

  for (const [propName, propType] of Object.entries(properties)) {
    const propPath = `${path}/${escapeJsonPath(propName)}`;
    const hasProp = Object.prototype.hasOwnProperty.call(value, propName);

    if (!hasProp) {
      if (isTypeValid(propType, undefined)) {
        continue;
      }
      ctx.recoveredPaths.push(propPath);
      if (fallbackObj && Object.prototype.hasOwnProperty.call(fallbackObj, propName)) {
        result[propName] = fallbackObj[propName];
        continue;
      }
      return hasFallback ? fallback : DROP_ITEM;
    }

    const propHasFallback = Boolean(
      fallbackObj && Object.prototype.hasOwnProperty.call(fallbackObj, propName)
    );
    const propFallback = propHasFallback ? fallbackObj![propName] : undefined;
    const sanitizedProp = sanitizeValue(
      ctx,
      propType,
      value[propName],
      propFallback,
      propHasFallback,
      propPath
    );

    if (sanitizedProp === DROP_ITEM) {
      return hasFallback ? fallback : DROP_ITEM;
    }
    result[propName] = sanitizedProp;
  }

  return result;
};

const sanitizeValue = (
  ctx: SanitizeContext,
  type: IAnyType,
  value: unknown,
  fallback: unknown,
  hasFallback: boolean,
  path: string
): unknown => {
  const currentType = unwrapLateType(type);

  if (isReferenceType(currentType)) {
    ctx.hasReferences = true;
  }

  if (isFrozenType(currentType)) {
    if (isTypeValid(currentType, value)) {
      return value;
    }
    ctx.recoveredPaths.push(path || '/');
    if (isOptionalType(currentType)) {
      const def = createDefaultValue(currentType);
      if (def !== NO_DEFAULT) {
        return def;
      }
    }
    return hasFallback ? fallback : DROP_ITEM;
  }

  if (isArrayType(currentType)) {
    if (value === undefined && isOptionalType(currentType) && isTypeValid(currentType, value)) {
      const def = createDefaultValue(currentType);
      return def !== NO_DEFAULT ? def : [];
    }
    if (!Array.isArray(value)) {
      ctx.recoveredPaths.push(path || '/');
      if (isOptionalType(currentType)) {
        const def = createDefaultValue(currentType);
        if (def !== NO_DEFAULT) {
          return def;
        }
      }
      return hasFallback ? fallback : DROP_ITEM;
    }
    const itemType = getCollectionChildType(currentType, 'array', ctx.childTypeCache);
    const sanitizedItems: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      const itemPath = `${path}/${i}`;
      const itemResult = sanitizeValue(ctx, itemType, value[i], undefined, false, itemPath);
      if (itemResult !== DROP_ITEM) {
        sanitizedItems.push(itemResult);
      }
    }
    return sanitizedItems;
  }

  if (isMapType(currentType)) {
    if (value === undefined && isOptionalType(currentType) && isTypeValid(currentType, value)) {
      const def = createDefaultValue(currentType);
      return def !== NO_DEFAULT ? def : {};
    }
    if (!isPlainObject(value)) {
      ctx.recoveredPaths.push(path || '/');
      if (isOptionalType(currentType)) {
        const def = createDefaultValue(currentType);
        if (def !== NO_DEFAULT) {
          return def;
        }
      }
      return hasFallback ? fallback : DROP_ITEM;
    }
    const itemType = getCollectionChildType(currentType, 'map', ctx.childTypeCache);
    const sanitizedMap: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      const entryPath = `${path}/${escapeJsonPath(key)}`;
      const entryResult = sanitizeValue(ctx, itemType, entryValue, undefined, false, entryPath);
      if (entryResult !== DROP_ITEM) {
        sanitizedMap[key] = entryResult;
      }
    }
    return sanitizedMap;
  }

  if (isOptionalType(currentType)) {
    if ((value === undefined || value === null) && isTypeValid(currentType, value)) {
      return value;
    }
    const optionalDefault = createDefaultValue(currentType);
    const effectiveFallback = optionalDefault !== NO_DEFAULT ? optionalDefault : fallback;
    const effectiveHasFallback = optionalDefault !== NO_DEFAULT || hasFallback;

    if (isUnionType(currentType)) {
      return sanitizeUnion(ctx, currentType, value, effectiveFallback, effectiveHasFallback, path);
    }

    const inner = (currentType as TypeWithSubTypes).getSubTypes?.();
    if (inner && !Array.isArray(inner)) {
      return sanitizeValue(ctx, inner, value, effectiveFallback, effectiveHasFallback, path);
    }

    if (isTypeValid(currentType, value)) {
      return value;
    }
    ctx.recoveredPaths.push(path || '/');
    return effectiveHasFallback ? effectiveFallback : DROP_ITEM;
  }

  if (isUnionType(currentType)) {
    return sanitizeUnion(ctx, currentType, value, fallback, hasFallback, path);
  }

  if (isModelType(currentType)) {
    return sanitizeModel(ctx, currentType, value, fallback, hasFallback, path);
  }

  if (isRefinementType(currentType)) {
    if (isTypeValid(currentType, value)) {
      return value;
    }
    const inner = (currentType as TypeWithSubTypes).getSubTypes?.();
    if (
      inner &&
      !Array.isArray(inner) &&
      (isModelType(inner) || isArrayType(inner) || isMapType(inner) || isLateType(inner))
    ) {
      const subCtx: SanitizeContext = {
        recoveredPaths: [],
        childTypeCache: ctx.childTypeCache,
        hasReferences: ctx.hasReferences,
      };
      const candidate = sanitizeValue(subCtx, inner, value, undefined, false, path);
      if (candidate !== DROP_ITEM && isTypeValid(currentType, candidate)) {
        ctx.recoveredPaths.push(...subCtx.recoveredPaths);
        ctx.hasReferences = subCtx.hasReferences;
        return candidate;
      }
    }
    ctx.recoveredPaths.push(path || '/');
    return hasFallback ? fallback : DROP_ITEM;
  }

  if (isReferenceType(currentType)) {
    ctx.hasReferences = true;
    if (isTypeValid(currentType, value)) {
      return value;
    }
    ctx.recoveredPaths.push(path || '/');
    return hasFallback ? fallback : DROP_ITEM;
  }

  if (isTypeValid(currentType, value)) {
    return value;
  }
  ctx.recoveredPaths.push(path || '/');
  return hasFallback ? fallback : DROP_ITEM;
};

const getReferenceFallback = (type: IAnyType, fallback: unknown): unknown => {
  if (isOptionalType(type)) {
    const def = createDefaultValue(type);
    if (def !== NO_DEFAULT) {
      return def;
    }
  }
  return fallback;
};

const cleanDanglingReferencesInSnapshot = <T extends IAnyModelType>(
  store: Instance<T>,
  type: IAnyType,
  value: unknown,
  fallback: unknown,
  path: string,
  childTypeCache: WeakMap<IAnyType, IAnyType>,
  recoveredPaths: string[]
): { value: unknown; changed: boolean } => {
  const currentType = unwrapLateType(type);

  if (isReferenceType(currentType)) {
    if (value !== undefined && value !== null && tryResolve(store, path) === undefined) {
      recoveredPaths.push(path || '/');
      return { value: getReferenceFallback(currentType, fallback), changed: true };
    }
    return { value, changed: false };
  }

  if (isOptionalType(currentType) && !isFrozenType(currentType)) {
    if (isUnionType(currentType)) {
      const branches = (currentType as TypeWithSubTypes).getSubTypes?.();
      if (Array.isArray(branches)) {
        for (const branch of branches) {
          if (isReferenceType(unwrapLateType(branch))) {
            if (value !== undefined && value !== null && tryResolve(store, path) === undefined) {
              recoveredPaths.push(path || '/');
              return { value: getReferenceFallback(currentType, fallback), changed: true };
            }
          }
        }
      }
    }
    const inner = (currentType as TypeWithSubTypes).getSubTypes?.();
    if (inner && !Array.isArray(inner)) {
      return cleanDanglingReferencesInSnapshot(
        store,
        inner,
        value,
        fallback,
        path,
        childTypeCache,
        recoveredPaths
      );
    }
  }

  if (isArrayType(currentType) && Array.isArray(value)) {
    const itemType = getCollectionChildType(currentType, 'array', childTypeCache);
    const unwrappedItem = unwrapLateType(itemType);
    let changed = false;
    const nextItems: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      const itemPath = `${path}/${i}`;
      if (isReferenceType(unwrappedItem)) {
        if (
          value[i] !== undefined &&
          value[i] !== null &&
          tryResolve(store, itemPath) === undefined
        ) {
          recoveredPaths.push(itemPath);
          changed = true;
          continue;
        }
        nextItems.push(value[i]);
      } else {
        const res = cleanDanglingReferencesInSnapshot(
          store,
          itemType,
          value[i],
          undefined,
          itemPath,
          childTypeCache,
          recoveredPaths
        );
        if (res.changed) {
          changed = true;
        }
        nextItems.push(res.value);
      }
    }
    return { value: changed ? nextItems : value, changed };
  }

  if (isMapType(currentType) && isPlainObject(value)) {
    const itemType = getCollectionChildType(currentType, 'map', childTypeCache);
    const unwrappedItem = unwrapLateType(itemType);
    let changed = false;
    const nextMap: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      const entryPath = `${path}/${escapeJsonPath(key)}`;
      if (isReferenceType(unwrappedItem)) {
        if (
          entryValue !== undefined &&
          entryValue !== null &&
          tryResolve(store, entryPath) === undefined
        ) {
          recoveredPaths.push(entryPath);
          changed = true;
          continue;
        }
        nextMap[key] = entryValue;
      } else {
        const res = cleanDanglingReferencesInSnapshot(
          store,
          itemType,
          entryValue,
          undefined,
          entryPath,
          childTypeCache,
          recoveredPaths
        );
        if (res.changed) {
          changed = true;
        }
        nextMap[key] = res.value;
      }
    }
    return { value: changed ? nextMap : value, changed };
  }

  if (isModelType(currentType) && isPlainObject(value)) {
    const fallbackObj = isPlainObject(fallback) ? fallback : undefined;
    let changed = false;
    const nextObj: Record<string, unknown> = { ...value };
    const properties = currentType.properties as Record<string, IAnyType> | undefined;
    if (!properties) {
      return { value, changed: false };
    }
    for (const [propName, propType] of Object.entries(properties)) {
      if (!Object.prototype.hasOwnProperty.call(value, propName)) {
        continue;
      }
      const propPath = `${path}/${escapeJsonPath(propName)}`;
      const res = cleanDanglingReferencesInSnapshot(
        store,
        propType,
        value[propName],
        fallbackObj?.[propName],
        propPath,
        childTypeCache,
        recoveredPaths
      );
      if (res.changed) {
        changed = true;
        nextObj[propName] = res.value;
      }
    }
    return { value: changed ? nextObj : value, changed };
  }

  return { value, changed: false };
};

const resetReferenceAtPath = (
  model: IAnyModelType,
  snapshot: Record<string, unknown>,
  fallbackSnapshot: Record<string, unknown>,
  rawPath: string,
  childTypeCache: WeakMap<IAnyType, IAnyType>
): boolean => {
  const segments = rawPath.split('/').slice(1).map(unescapeJsonPath);
  if (segments.length === 0) {
    return false;
  }

  let currentType: IAnyType = model;
  let currentVal: unknown = snapshot;
  let currentFallback: unknown = fallbackSnapshot;

  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    currentType = unwrapLateType(currentType);
    if (isOptionalType(currentType) && !isArrayType(currentType) && !isMapType(currentType)) {
      const inner = (currentType as TypeWithSubTypes).getSubTypes?.();
      if (inner && !Array.isArray(inner)) {
        currentType = unwrapLateType(inner);
      }
    }
    if (isModelType(currentType) && isPlainObject(currentVal)) {
      currentType = currentType.properties[seg];
      currentVal = currentVal[seg];
      currentFallback = isPlainObject(currentFallback) ? currentFallback[seg] : undefined;
    } else if (isArrayType(currentType) && Array.isArray(currentVal)) {
      const idx = Number(seg);
      currentType = getCollectionChildType(currentType, 'array', childTypeCache);
      currentVal = currentVal[idx];
      currentFallback = Array.isArray(currentFallback) ? currentFallback[idx] : undefined;
    } else if (isMapType(currentType) && isPlainObject(currentVal)) {
      currentType = getCollectionChildType(currentType, 'map', childTypeCache);
      currentVal = currentVal[seg];
      currentFallback = isPlainObject(currentFallback) ? currentFallback[seg] : undefined;
    } else {
      return false;
    }
    if (!currentType) {
      return false;
    }
  }

  const lastSeg = segments[segments.length - 1];
  currentType = unwrapLateType(currentType);

  if (isArrayType(currentType) && Array.isArray(currentVal)) {
    const idx = Number(lastSeg);
    if (idx >= 0 && idx < currentVal.length) {
      currentVal.splice(idx, 1);
      return true;
    }
    return false;
  }

  if (isMapType(currentType) && isPlainObject(currentVal)) {
    if (Object.prototype.hasOwnProperty.call(currentVal, lastSeg)) {
      delete currentVal[lastSeg];
      return true;
    }
    return false;
  }

  if (isModelType(currentType) && isPlainObject(currentVal)) {
    const propType = currentType.properties[lastSeg];
    if (!propType) {
      return false;
    }
    const fb = isPlainObject(currentFallback) ? currentFallback[lastSeg] : undefined;
    currentVal[lastSeg] = getReferenceFallback(propType, fb);
    return true;
  }

  return false;
};

const extractDanglingReferencePath = (error: Error): string | null => {
  const match = error.message.match(/\(from node:\s*([^)]+)\)/);
  return match ? match[1].trim() : null;
};

export const hydrateStore = <T extends IAnyModelType>(
  model: T,
  store: Instance<T>,
  snapshot: unknown,
  options?: HydrateStoreOptions
): HydrateStoreResult => {
  try {
    applySnapshot(store, snapshot as SnapshotIn<T>);
    return { status: 'full', recoveredPaths: [] };
  } catch (error) {
    if (options?.partialHydration === false) {
      throw error;
    }

    if (!(error instanceof Error && error.message.startsWith('[mobx-state-tree]'))) {
      throw error;
    }

    const fallbackSnapshot = getSnapshot(store) as Record<string, unknown>;
    const ctx: SanitizeContext = {
      recoveredPaths: [],
      childTypeCache: new WeakMap(),
      hasReferences: false,
    };

    let sanitized = sanitizeModel(ctx, model, snapshot, fallbackSnapshot, true, '') as Record<
      string,
      unknown
    >;

    const maxReferenceRetries = 10;
    for (let attempt = 0; attempt <= maxReferenceRetries; attempt++) {
      try {
        applySnapshot(store, sanitized as SnapshotIn<T>);
        break;
      } catch (applyError) {
        if (
          applyError instanceof Error &&
          applyError.message.includes('Failed to resolve reference') &&
          attempt < maxReferenceRetries
        ) {
          const refPath = extractDanglingReferencePath(applyError);
          if (
            refPath &&
            resetReferenceAtPath(model, sanitized, fallbackSnapshot, refPath, ctx.childTypeCache)
          ) {
            ctx.recoveredPaths.push(refPath);
            continue;
          }
        }
        throw applyError;
      }
    }

    if (ctx.hasReferences) {
      const cleaned = cleanDanglingReferencesInSnapshot(
        store,
        model,
        sanitized,
        fallbackSnapshot,
        '',
        ctx.childTypeCache,
        ctx.recoveredPaths
      );
      if (cleaned.changed) {
        sanitized = cleaned.value as Record<string, unknown>;
        applySnapshot(store, sanitized as SnapshotIn<T>);
      }
    }

    const recoveredPaths = Array.from(new Set(ctx.recoveredPaths));
    return {
      status: recoveredPaths.length === 0 ? 'full' : 'partial',
      recoveredPaths,
    };
  }
};

export default hydrateStore;
