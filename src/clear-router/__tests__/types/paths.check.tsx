import { Link, useNavigate, useParams, type LinkProps, type ParamsFor } from '../../index';

type AppPaths =
	| '/playground/cache'
	| '/playground/product/:productId'
	| '/playground/nest/:nestId/item/:itemId'
	| '/playground/user/[userId]'
	| '/playground/team/[teamId]/member/:memberId';

export const ValidLinks = () => (
	<>
		<Link to="/anything/at/all" />
		<Link path="/playground/product/:productId" params={{ productId: '7' }} />
		<Link path="/playground/product/:productId" params={{ productId: 7 }} />
		<Link path="/playground/cache" />
		<Link path="/playground/user/[userId]" params={{ userId: '7' }} />
		<Link path="/playground/user/[userId]" params={{ userId: 7 }} />
		<Link path="/playground/team/[teamId]/member/:memberId" params={{ teamId: 't1', memberId: 7 }} />
	</>
);

export const AppLink = <T extends HTMLElement = HTMLAnchorElement>(props: LinkProps<T, AppPaths>) => (
	<Link {...props} />
);

export const StrictLinks = () => (
	<>
		<AppLink path="/playground/cache" />
		<AppLink path="/playground/product/:productId" params={{ productId: '7' }} />
		<AppLink path="/playground/user/[userId]" params={{ userId: '7' }} />
		<AppLink path="/playground/team/[teamId]/member/:memberId" params={{ teamId: 't1', memberId: 7 }} />
	</>
);

// @ts-expect-error — unknown path
export const BadPath = () => <AppLink path="/playgroud/cache" />;

// @ts-expect-error — missing params
export const MissingParams = () => <AppLink path="/playground/product/:productId" />;

// @ts-expect-error — wrong param name
export const WrongParam = () => <AppLink path="/playground/product/:productId" params={{ id: '7' }} />;

// @ts-expect-error — params on a segment-less path
export const ExtraParams = () => <AppLink path="/playground/cache" params={{ tab: 'info' }} />;

// @ts-expect-error — missing params, inferred from the literal itself without any union
export const InferredMissingParams = () => <Link path="/playground/product/:productId" />;

// @ts-expect-error — missing params for a bracketed path
export const MissingBracketParams = () => <AppLink path="/playground/user/[userId]" />;

// @ts-expect-error — wrong param name for a bracketed path
export const WrongBracketParam = () => <AppLink path="/playground/user/[userId]" params={{ id: '7' }} />;

// @ts-expect-error — missing params, inferred from the bracketed literal
export const InferredMissingBracketParams = () => <Link path="/playground/user/[userId]" />;

export const ParamsHook = () => {
	const { productId } = useParams<'/playground/product/:productId'>();
	const id: string = productId;
	return <>{id}</>;
};

export const BracketParamsHook = () => {
	const { userId } = useParams<'/playground/user/[userId]'>();
	const id: string = userId;
	return <>{id}</>;
};

export const LegacyParamsHook = () => {
	const { productId } = useParams<{ productId: string }>();
	return <>{productId}</>;
};

export const NavigateProbe = () => {
	const navigate = useNavigate();
	return (
		<button
			onClick={() => {
				void navigate({ path: '/playground/product/:productId', params: { productId: '7' } });
				void navigate({ path: '/playground/product/:productId', params: { productId: '7' }, replace: true });
				void navigate({ path: '/playground/product/:productId', params: { productId: 7 }, replace: false });
				void navigate({ path: '/playground/user/[userId]', params: { userId: '7' }, replace: true });
				void navigate({
					path: '/playground/team/[teamId]/member/:memberId',
					params: { teamId: 't1', memberId: 7 },
					replace: true,
				});
				void navigate('/plain/string');
			}}
		>
			go
		</button>
	);
};

export const BadNavigate = () => {
	const navigate = useNavigate();
	// @ts-expect-error — missing params in navigate
	return <button onClick={() => navigate({ path: '/playground/product/:productId' })}>go</button>;
};

export const BadBracketNavigate = () => {
	const navigate = useNavigate();
	// @ts-expect-error — missing params for a bracketed path in navigate
	return <button onClick={() => navigate({ path: '/playground/user/[userId]', replace: true })}>go</button>;
};

export const WrongBracketNavigate = () => {
	const navigate = useNavigate();
	// @ts-expect-error — wrong param name for a bracketed path in navigate
	return <button onClick={() => navigate({ path: '/playground/user/[userId]', params: { id: '7' } })}>go</button>;
};

type Equal<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

// ParamsFor distributes over a union instead of merging every path's params.
export type ParamsForUnionCheck = Expect<
	Equal<ParamsFor<'/playground/product/:productId' | '/playground/user/[userId]'>, { productId: string } | { userId: string }>
>;
export type ParamsForSingleCheck = Expect<
	Equal<ParamsFor<'/playground/team/[teamId]/member/:memberId'>, { teamId: string; memberId: string }>
>;
