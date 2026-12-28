// PROTOTYPE (GH #226), throwaway: dev builds only.
import { dev } from '$app/environment';
import { error } from '@sveltejs/kit';

/** @param {{ data: { lan: string | null } }} event */
export function load({ data }) {
	if (!dev) error(404, 'Not found');
	return data;
}
