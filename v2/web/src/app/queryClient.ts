import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 10, // 10 min fresh
      gcTime: 1000 * 60 * 60, // 1 hour kept in memory
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});
