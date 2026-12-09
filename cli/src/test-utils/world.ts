/**
 * Brightfold, the fictional company that every Altertable test, example, and demo shares.
 *
 * Brightfold sells a collaborative whiteboard to product and design teams. Maya Okafor, its
 * Head of Data, is the signed-in user. The frontend repository tells the same story with the
 * same names, so CLI output, app screens, and docs agree. Use these values instead of
 * placeholders such as Acme, Jane, Alice, or foo.
 */
export const brightfold = {
  organization: { name: 'Brightfold', slug: 'brightfold' },
  user: {
    type: 'User',
    name: 'Maya Okafor',
    email: 'maya.okafor@brightfold.io',
  },
  serviceAccount: {
    type: 'ServiceAccount',
    name: 'Billing sync',
    slug: 'billing-sync',
  },
  /** Lakehouse (data plane) username for HTTP Basic auth. */
  lakehouseUser: 'brightfold_prod',
  /** Profile names derived from `<org>_<env>`. */
  profiles: {
    production: 'brightfold_production',
    staging: 'brightfold_staging',
  },
  warehouse: {
    name: 'Warehouse',
    slug: 'warehouse',
    engine: 'altertable',
    catalog: 'warehouse',
  },
  appReplica: {
    name: 'App replica',
    slug: 'app-replica',
    engine: 'postgres',
    catalog: 'app_replica',
  },
  /** Customer workspaces, as rows of `warehouse.app.accounts`. */
  accounts: [
    { id: 1, name: 'Harbor Studio' },
    { id: 2, name: 'Juniper Labs' },
    { id: 3, name: 'Copperline Health' },
    { id: 4, name: 'Redwood Logistics' },
    { id: 5, name: 'Atlas Partners' },
    { id: 6, name: 'Lumen Robotics' },
  ],
} as const;
