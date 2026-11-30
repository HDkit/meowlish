const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const path = require('path');
const { join } = require('path');

class SwcrcDirPlugin {
	apply(compiler) {
		const rule = compiler.options.module.rules.find(rule => rule?.loader?.includes('swc-loader'));

		if (rule) {
			rule.options = rule.options || {};
			rule.options.configFile = path.join(compiler.context, '.swcrc');
		}
	}
}

// Nx forces module concatenation (scope hoisting). When two hoisted modules declare the same
// top-level name (e.g. a DTO and a generated proto interface), webpack renames one of them, which
// changes the class's runtime `.name`. @nestjs/swagger names OpenAPI schemas after `.name`, so
// /reference showed `get_presigned_url_req_dto_GetPresignedUrlDto` instead of `GetPresignedUrlDto`.
class KeepClassNamesPlugin {
	apply(compiler) {
		compiler.options.optimization.concatenateModules = false;
	}
}

module.exports = {
	output: {
		path: join(__dirname, '../../dist/apps/gateway'),
		clean: true,
		...(process.env.NODE_ENV !== 'production' && {
			devtoolModuleFilenameTemplate: '[absolute-resource-path]',
		}),
	},
	plugins: [
		new NxAppWebpackPlugin({
			target: 'node',
			compiler: 'swc',
			main: './src/main.ts',
			tsConfig: './tsconfig.app.json',
			// assets: ['./src/assets'],
			optimization: false,
			outputHashing: 'none',
			generatePackageJson: true,
			sourceMap: true,
		}),
		new SwcrcDirPlugin(),
		new KeepClassNamesPlugin(),
	],
};
