// While an administrator is viewing the app as somebody else (src/viewAs.js),
// nothing may be written. The screens already grey out what that person could
// not edit, but a director's view shows editable controls, and an edit made
// there would be saved with the ADMIN's rights: a change nobody can tell was
// not the director's. So the guard sits on the client itself, below every
// screen, and refuses the write instead of trusting each screen to remember.
//
// What gets through is an allow-list, not a block-list, so a function added
// next year is refused until somebody decides it is safe:
export const READ_ONLY_RPCS = new Set([
  'my_writable_modules',
  'my_writable_inventory',
  'can_manage_roster',
  'org_members_list',
  'view_as_members',
  'view_as_snapshot',
  // The admin's own heartbeat. Allowed because it is true: the admin is
  // using the app. It never touches the person being viewed.
  'touch_member_activity',
]);

const WRITE_VERBS = new Set(['insert', 'update', 'upsert', 'delete']);
const STORAGE_WRITE_VERBS = new Set(['upload', 'update', 'remove', 'move', 'copy', 'createSignedUploadUrl']);

export const VIEW_AS_CODE = 'VIEW_AS_READONLY';

function refusal(message) {
  return { data: null, error: { message, code: VIEW_AS_CODE, details: null, hint: null }, count: null, status: 403, statusText: 'Forbidden' };
}

// A stand-in for a supabase-js builder that has been refused. Every chained
// call (.select().single(), .eq(), ...) returns it again, and awaiting it
// yields { data: null, error } the way a real refusal does — no throw, so
// callers that check `error` behave exactly as they would on an RLS denial.
function refusedBuilder(message) {
  const result = refusal(message);
  const self = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') return (res, rej) => Promise.resolve(result).then(res, rej);
      if (prop === 'catch') return (rej) => Promise.resolve(result).catch(rej);
      if (prop === 'finally') return (fn) => Promise.resolve(result).finally(fn);
      return () => self;
    },
    apply() {
      return self;
    },
  });
  return self;
}

export function guardClient(client, getBlock) {
  const blocked = () => {
    const b = getBlock();
    return b ? b : null;
  };

  const guardStorage = (bucketApi) =>
    new Proxy(bucketApi, {
      get(target, prop) {
        const v = target[prop];
        if (STORAGE_WRITE_VERBS.has(prop)) {
          return (...args) => {
            const b = blocked();
            return b ? refusedBuilder(b) : v.apply(target, args);
          };
        }
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });

  return new Proxy(client, {
    get(target, prop) {
      const v = target[prop];
      if (prop === 'from') {
        return (table) => {
          const builder = target.from(table);
          return new Proxy(builder, {
            get(bt, bp) {
              const bv = bt[bp];
              if (WRITE_VERBS.has(bp)) {
                return (...args) => {
                  const b = blocked();
                  return b ? refusedBuilder(b) : bv.apply(bt, args);
                };
              }
              return typeof bv === 'function' ? bv.bind(bt) : bv;
            },
          });
        };
      }
      if (prop === 'rpc') {
        return (name, ...rest) => {
          const b = blocked();
          if (b && !READ_ONLY_RPCS.has(name)) return refusedBuilder(b);
          return target.rpc(name, ...rest);
        };
      }
      if (prop === 'storage') {
        const storage = target.storage;
        return new Proxy(storage, {
          get(st, sp) {
            const sv = st[sp];
            if (sp === 'from') return (bucket) => guardStorage(st.from(bucket));
            return typeof sv === 'function' ? sv.bind(st) : sv;
          },
        });
      }
      if (prop === 'functions') {
        return new Proxy(target.functions, {
          get(ft, fp) {
            const fv = ft[fp];
            if (fp === 'invoke') {
              return (...args) => {
                const b = blocked();
                return b ? Promise.resolve(refusal(b)) : fv.apply(ft, args);
              };
            }
            return typeof fv === 'function' ? fv.bind(ft) : fv;
          },
        });
      }
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}
