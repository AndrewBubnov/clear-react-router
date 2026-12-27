import { useParams } from '../../index';

// The old typed-path syntax must not compile after typed paths were removed:
// a path literal is not a params shape, and the runtime returns an object —
// accepting it would type object data as a string and crash at runtime.
export const useParamsProbe = () => {
	// @ts-expect-error path literal is not an object shape
	const legacyParams = useParams<'/product/:id'>();

	// @ts-expect-error params are an object, not a primitive
	const primitiveParams = useParams<number>();

	const plain = useParams();
	const plainId: string = plain.id;

	const manual = useParams<{ id: string }>();
	const manualId: string = manual.id;

	interface SlugParams {
		slug: string;
	}
	const iface = useParams<SlugParams>();
	const slug: string = iface.slug;

	const optional = useParams<{ id?: string }>();
	const optionalId: string | undefined = optional.id;

	return { legacyParams, primitiveParams, plainId, manualId, slug, optionalId };
};
