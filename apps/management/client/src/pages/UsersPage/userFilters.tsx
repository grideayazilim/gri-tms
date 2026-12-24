import { USER_ROLE_LIST, USER_ROLE_LABELS, USER_STATUS } from '@timesheet/shared';
import type { FilterField } from '../../hooks/data/useFilter';

export const userFilterConfig = (
  locations: { label: string; value: string }[],
  units: { label: string; value: string }[]
): FilterField[] => [
  {
    key: 'locationId',
    apiParam: 'locationId',
    label: 'Yerleşke',
    type: 'select',
    options: locations,
    defaultOption: 'Tüm Yerleşkeler',
  },
  {
    key: 'unitId',
    apiParam: 'unitId',
    label: 'Birim',
    type: 'select',
    options: units,
    defaultOption: 'Tüm Birimler',
  },
  {
    key: 'role',
    apiParam: 'role',
    label: 'Rol',
    type: 'select',
    options: USER_ROLE_LIST.map((role) => ({ value: role, label: USER_ROLE_LABELS[role] })),
    defaultOption: 'Tüm Roller',
  },
  {
    key: 'status',
    apiParam: 'status',
    label: 'Durum',
    type: 'select',
    options: [
      { value: USER_STATUS.ACTIVE, label: 'Aktif' },
      { value: USER_STATUS.PENDING, label: 'Onay Bekliyor' },
    ],
    defaultOption: 'Tüm Durumlar',
  },
  {
    key: 'search',
    apiParam: 'search',
    label: 'Kullanıcı Ara',
    type: 'text',
  },
];
