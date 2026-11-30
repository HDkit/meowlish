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

/** BullMQ imports the processor files and needs their default export, so those entries keep it. */
class WorkerEntryExportsPlugin {
	apply(compiler) {
		for (const name of ['worker', 'verification-worker', 'image-worker']) {
			compiler.options.entry[name].library = { type: 'commonjs2' };
		}
	}
}

module.exports = {
	output: {
		path: join(__dirname, '../../dist/apps/file-service'),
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
			// BullMQ processor files (see the queues' registerQueue): `worker` and
			// `verification-worker` run in worker threads, `image-worker` in a forked child process
			additionalEntryPoints: [
				{ entryName: 'worker', entryPath: './src/worker.ts' },
				{ entryName: 'verification-worker', entryPath: './src/verification-worker.ts' },
				{ entryName: 'image-worker', entryPath: './src/image-worker.ts' },
			],
			tsConfig: './tsconfig.app.json',
			// assets: ['./src/assets'],
			optimization: false,
			outputHashing: 'none',
			generatePackageJson: true,
			sourceMap: true,
		}),
		new SwcrcDirPlugin(),
		new WorkerEntryExportsPlugin(),
	],
};
