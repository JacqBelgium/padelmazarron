'use client'

import React, { createContext, useContext } from 'react'
import { useTenant, DEFAULT_TENANT, type Account, type Tenant } from '@/lib/useTenant'

interface TenantContextValue extends Tenant {
  laden: boolean
  account: Account | null
  updateTenant: (tenant: Tenant) => void
}

const TenantContext = createContext<TenantContextValue>({ ...DEFAULT_TENANT, laden: false, account: null, updateTenant: () => {} })

export function TenantProvider({ children }: { children: React.ReactNode }) {
  const tenant = useTenant()
  return <TenantContext.Provider value={tenant}>{children}</TenantContext.Provider>
}

export function useTenantContext() {
  return useContext(TenantContext)
}
