import { useCallback, useEffect, useRef, useState } from 'react'
import type { ThemeMode } from '../types'

export function useThemeChange(confirmed: ThemeMode, persist: (theme: ThemeMode) => Promise<boolean>) {
  const [requested, setRequested] = useState<ThemeMode | null>(null)
  const request = useRef(0)
  useEffect(() => {
    const outstanding = request
    return () => {
      outstanding.current++
    }
  }, [])

  const changeTheme = useCallback(
    (theme: ThemeMode) => {
      const id = ++request.current
      setRequested(theme)
      const finish = () => {
        if (request.current === id) setRequested(null)
      }
      void persist(theme).then(finish, finish)
    },
    [persist],
  )

  return { theme: requested ?? confirmed, changeTheme }
}
